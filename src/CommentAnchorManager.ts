import * as vscode from 'vscode';
import { CommentNode, SerializedRange } from './types';
import { toVscodeRange, toSerializedRange, adjustAnchors } from './AnchorTracker';
import { PersistenceService } from './PersistenceService';

function generateId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}

export class CommentAnchorManager {
  private comments: Map<string, CommentNode>;
  private decorationType: vscode.TextEditorDecorationType;
  private persistence: PersistenceService;
  private refreshTimer: ReturnType<typeof setTimeout> | undefined;

  private readonly _onCommentChanged = new vscode.EventEmitter<CommentNode | null>();
  public readonly onCommentChanged = this._onCommentChanged.event;

  private readonly _onCommentRemoved = new vscode.EventEmitter<string>();
  public readonly onCommentRemoved = this._onCommentRemoved.event;

  constructor(context: vscode.ExtensionContext) {
    this.persistence = new PersistenceService(context.workspaceState);
    this.comments = this.persistence.load();

    this.decorationType = vscode.window.createTextEditorDecorationType({
      backgroundColor: 'rgba(255, 213, 79, 0.25)',
      rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed,
      isWholeLine: false,
      overviewRulerColor: 'rgba(255, 213, 79, 0.7)',
      overviewRulerLane: vscode.OverviewRulerLane.Right,
      gutterIconPath: vscode.Uri.joinPath(context.extensionUri, 'resources', 'comment-icon.svg'),
      gutterIconSize: '80%',
    });

    context.subscriptions.push(this.decorationType, this._onCommentChanged, this._onCommentRemoved);
  }

  addComment(editor: vscode.TextEditor, selection: vscode.Selection, userComment: string): CommentNode {
    const range = toSerializedRange(selection);
    const selectedText = editor.document.getText(selection);
    const now = Date.now();

    const comment: CommentNode = {
      id: generateId(),
      documentUri: editor.document.uri.toString(),
      range,
      selectedText,
      userComment,
      createdAt: now,
      updatedAt: now,
      isActive: true,
    };

    this.comments.set(comment.id, comment);
    this.persistence.save(this.comments);
    this.refreshDecorations(editor);
    this._onCommentChanged.fire(comment);

    return comment;
  }

  removeComment(commentId: string): void {
    this.comments.delete(commentId);
    this.persistence.save(this.comments);
    this._onCommentRemoved.fire(commentId);

    const editor = vscode.window.activeTextEditor;
    if (editor) {
      this.refreshDecorations(editor);
    }
  }

  getComment(commentId: string): CommentNode | undefined {
    return this.comments.get(commentId);
  }

  getCommentsForDocument(uri: vscode.Uri): CommentNode[] {
    const uriStr = uri.toString();
    return [...this.comments.values()].filter(c => c.documentUri === uriStr);
  }

  getAllComments(): CommentNode[] {
    return [...this.comments.values()];
  }

  updateSelectedText(commentId: string, newText: string): void {
    const comment = this.comments.get(commentId);
    if (!comment) return;
    comment.selectedText = newText;
    comment.updatedAt = Date.now();
    this.persistence.save(this.comments);
    this._onCommentChanged.fire(comment);
  }

  updateUserComment(commentId: string, userComment: string): void {
    const comment = this.comments.get(commentId);
    if (!comment) return;
    comment.userComment = userComment;
    comment.updatedAt = Date.now();
    this.persistence.save(this.comments);
    this.refreshDecorations();
    this._onCommentChanged.fire(comment);
  }

  getCommentCount(): number {
    return this.comments.size;
  }

  clearAllComments(): void {
    const ids = [...this.comments.keys()];
    this.comments.clear();
    this.persistence.save(this.comments);
    for (const id of ids) {
      this._onCommentRemoved.fire(id);
    }
    const editor = vscode.window.activeTextEditor;
    if (editor) {
      this.refreshDecorations(editor);
    }
  }

  clearCommentsForDocument(documentUri: string): void {
    const idsToRemove: string[] = [];
    for (const [id, comment] of this.comments) {
      if (comment.documentUri === documentUri) {
        idsToRemove.push(id);
      }
    }
    for (const id of idsToRemove) {
      this.comments.delete(id);
      this._onCommentRemoved.fire(id);
    }
    if (idsToRemove.length > 0) {
      this.persistence.save(this.comments);
      const editor = vscode.window.activeTextEditor;
      if (editor) {
        this.refreshDecorations(editor);
      }
    }
  }

  hasCommentsForDocument(documentUri: string): boolean {
    for (const comment of this.comments.values()) {
      if (comment.documentUri === documentUri) {
        return true;
      }
    }
    return false;
  }

  handleDocumentChange(event: vscode.TextDocumentChangeEvent): void {
    if (event.contentChanges.length === 0) return;

    const result = adjustAnchors(this.comments, event);

    for (const id of result.destroyed) {
      this.comments.delete(id);
      this._onCommentRemoved.fire(id);
    }

    if (result.modified.length > 0 || result.destroyed.length > 0) {
      this.persistence.save(this.comments);
      this.debouncedRefresh();
    }
  }

  refreshDecorations(editor?: vscode.TextEditor): void {
    const target = editor ?? vscode.window.activeTextEditor;
    if (!target) return;

    const docComments = this.getCommentsForDocument(target.document.uri);
    const decorations: vscode.DecorationOptions[] = docComments.map(c => ({
      range: toVscodeRange(c.range),
      hoverMessage: new vscode.MarkdownString(`**Crab:** ${c.userComment}`),
    }));
    target.setDecorations(this.decorationType, decorations);
  }

  async revealComment(commentId: string): Promise<void> {
    const comment = this.comments.get(commentId);
    if (!comment) return;

    const uri = vscode.Uri.parse(comment.documentUri);
    const doc = await vscode.workspace.openTextDocument(uri);
    const editor = await vscode.window.showTextDocument(doc);
    const range = toVscodeRange(comment.range);
    editor.revealRange(range, vscode.TextEditorRevealType.InCenter);
    editor.selection = new vscode.Selection(range.start, range.end);
  }

  private debouncedRefresh(): void {
    if (this.refreshTimer) {
      clearTimeout(this.refreshTimer);
    }
    this.refreshTimer = setTimeout(() => {
      this.refreshDecorations();
    }, 150);
  }

  dispose(): void {
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    this.persistence.saveImmediate(this.comments);
  }
}
