import * as vscode from 'vscode';
import { CommentNode, ExtToWebviewMessage, WebviewToExtMessage, ThreadMessage, ModelConfig, ModelOption } from './types';
import { CommentAnchorManager } from './CommentAnchorManager';
import { ClaudeService } from './ClaudeService';
import { buildSystemPrompt, CommentBatchEntry } from './systemPrompt';
import { ChildProcess } from 'child_process';

function generateId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}

const DOCUMENT_CHATS_KEY = 'crab.documentChats';
const MODEL_CONFIG_KEY = 'crab.modelConfig';

const DEFAULT_MODEL_CONFIG: ModelConfig = { modelAlias: 'sonnet', effort: 'high' };

export class ChatViewProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = 'crab.chatView';

  private view?: vscode.WebviewView;
  private allDocumentChats: Record<string, ThreadMessage[]>;
  private activeDocumentUri: string | null = null;
  private claude = new ClaudeService();
  private activeProcesses = new Map<string, ChildProcess>();
  private modelConfig: ModelConfig;
  private availableModels: ModelOption[] = [];

  constructor(
    private extensionUri: vscode.Uri,
    private anchorManager: CommentAnchorManager,
    private workspaceState: vscode.Memento,
  ) {
    this.allDocumentChats = workspaceState.get<Record<string, ThreadMessage[]>>(DOCUMENT_CHATS_KEY, {});
    this.modelConfig = workspaceState.get<ModelConfig>(MODEL_CONFIG_KEY, DEFAULT_MODEL_CONFIG);
    anchorManager.onCommentChanged(() => {
      this.sendPendingComments();
    });
    anchorManager.onCommentRemoved(() => {
      this.sendPendingComments();
    });
    this.discoverModelsInBackground();
  }

  private async discoverModelsInBackground(): Promise<void> {
    try {
      this.availableModels = await this.claude.discoverModels();
      this.postMessage({ type: 'availableModels', models: this.availableModels });
    } catch {
      // Fall back to basic aliases if discovery fails
      this.availableModels = [
        { alias: 'sonnet', displayLabel: 'Sonnet' },
        { alias: 'opus', displayLabel: 'Opus' },
        { alias: 'haiku', displayLabel: 'Haiku' },
      ];
      this.postMessage({ type: 'availableModels', models: this.availableModels });
    }
  }

  setActiveDocument(uri: string | null): void {
    if (uri === this.activeDocumentUri) return;
    this.activeDocumentUri = uri;

    const fileName = uri ? this.extractFileName(uri) : null;
    this.postMessage({ type: 'documentChanged', uri, fileName });

    const messages = uri ? (this.allDocumentChats[uri] ?? []) : [];
    this.postMessage({ type: 'allGeneralMessages', messages });
    this.sendPendingComments();
  }

  private extractFileName(uri: string): string {
    try {
      const parsed = vscode.Uri.parse(uri);
      const parts = parsed.path.split('/');
      return parts[parts.length - 1] || uri;
    } catch {
      return uri;
    }
  }

  private get currentMessages(): ThreadMessage[] {
    if (!this.activeDocumentUri) return [];
    return this.allDocumentChats[this.activeDocumentUri] ?? [];
  }

  private pushMessage(msg: ThreadMessage): void {
    if (!this.activeDocumentUri) return;
    if (!this.allDocumentChats[this.activeDocumentUri]) {
      this.allDocumentChats[this.activeDocumentUri] = [];
    }
    this.allDocumentChats[this.activeDocumentUri].push(msg);
    this.workspaceState.update(DOCUMENT_CHATS_KEY, this.allDocumentChats);
  }

  resolveWebviewView(
    webviewView: vscode.WebviewView,
    _context: vscode.WebviewViewResolveContext,
    _token: vscode.CancellationToken,
  ): void {
    this.view = webviewView;

    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [this.extensionUri],
    };

    webviewView.webview.html = this.getHtmlContent(webviewView.webview);

    webviewView.webview.onDidReceiveMessage((msg: WebviewToExtMessage) => {
      switch (msg.type) {
        case 'ready':
          this.sendPendingComments();
          this.postMessage({
            type: 'allGeneralMessages',
            messages: this.currentMessages,
          });
          if (this.activeDocumentUri) {
            this.postMessage({
              type: 'documentChanged',
              uri: this.activeDocumentUri,
              fileName: this.extractFileName(this.activeDocumentUri),
            });
          }
          this.postMessage({ type: 'modelConfig', config: this.modelConfig });
          if (this.availableModels.length > 0) {
            this.postMessage({ type: 'availableModels', models: this.availableModels });
          }
          break;
        case 'sendGeneralMessage':
          this.handleGeneralMessage(msg.content);
          break;
        case 'removeComment':
          this.anchorManager.removeComment(msg.commentId);
          break;
        case 'navigateToAnchor':
          this.anchorManager.revealComment(msg.commentId);
          break;
        case 'submitComments':
          this.handleSubmitComments();
          break;
        case 'updateComment':
          this.anchorManager.updateUserComment(msg.commentId, msg.userComment);
          break;
        case 'applyEdit':
          this.handleApplyEdit(msg);
          break;
        case 'applyAllEdits':
          this.handleApplyAllEdits(msg.edits);
          break;
        case 'setModelConfig':
          this.modelConfig = msg.config;
          this.workspaceState.update(MODEL_CONFIG_KEY, this.modelConfig);
          break;
        case 'refineEdit':
          this.handleRefineEdit(msg);
          break;
      }
    });
  }

  postMessage(message: ExtToWebviewMessage): void {
    this.view?.webview.postMessage(message);
  }

  private sendPendingComments(): void {
    let comments: CommentNode[] = [];
    if (this.activeDocumentUri) {
      comments = this.anchorManager.getCommentsForDocument(
        vscode.Uri.parse(this.activeDocumentUri),
      );
    }
    this.postMessage({ type: 'pendingComments', comments });
  }

  private handleGeneralMessage(content: string): void {
    if (!this.activeDocumentUri) {
      this.postMessage({ type: 'error', message: 'Open a Markdown document to chat.' });
      return;
    }

    const userMsg: ThreadMessage = {
      id: generateId(),
      role: 'user',
      content,
      timestamp: Date.now(),
    };
    this.pushMessage(userMsg);

    const editor = vscode.window.activeTextEditor;
    let docText: string | undefined;
    if (editor && editor.document.languageId === 'markdown') {
      docText = editor.document.getText();
    }

    const systemPrompt = buildSystemPrompt({
      mode: 'general',
      documentContent: docText,
    });

    const messages = this.currentMessages;
    const historyParts: string[] = [];
    const recentHistory = messages.slice(-11, -1);
    for (const msg of recentHistory) {
      historyParts.push(`${msg.role === 'user' ? 'User' : 'Assistant'}: ${msg.content}`);
    }
    historyParts.push(`User: ${content}`);

    const prompt = systemPrompt + '\n\n' + historyParts.join('\n');

    this.streamToGeneralChat(prompt);
  }

  private async handleSubmitComments(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor || editor.document.languageId !== 'markdown') {
      this.postMessage({ type: 'error', message: 'No active Markdown document' });
      return;
    }

    const allComments = this.anchorManager.getAllComments();
    const docUri = editor.document.uri.toString();
    const docComments = allComments.filter(c => c.documentUri === docUri);

    if (docComments.length === 0) {
      this.postMessage({ type: 'error', message: 'No comments on the active document' });
      return;
    }

    const docText = editor.document.getText();

    // Build batch entries with current text at range
    const batch: CommentBatchEntry[] = [];
    for (const c of docComments) {
      let currentText = c.selectedText;
      try {
        const doc = await vscode.workspace.openTextDocument(vscode.Uri.parse(c.documentUri));
        const range = new vscode.Range(
          c.range.startLine, c.range.startCharacter,
          c.range.endLine, c.range.endCharacter,
        );
        currentText = doc.getText(range) || c.selectedText;
      } catch { /* use original */ }

      batch.push({
        lineRange: { start: c.range.startLine + 1, end: c.range.endLine + 1 },
        selectedText: currentText,
        userComment: c.userComment,
      });
    }

    // Synthetic user message
    const summaryLines = docComments.map((c, i) =>
      `${i + 1}. Lines ${c.range.startLine + 1}-${c.range.endLine + 1}: "${c.userComment}"`
    );
    const userContent = `Submitted ${docComments.length} comment(s) for review:\n${summaryLines.join('\n')}`;
    const userMsg: ThreadMessage = {
      id: generateId(),
      role: 'user',
      content: userContent,
      timestamp: Date.now(),
    };
    this.pushMessage(userMsg);

    const systemPrompt = buildSystemPrompt({
      mode: 'comment-batch',
      documentContent: docText,
      commentBatch: batch,
    });

    const messages = this.currentMessages;
    const historyParts: string[] = [];
    const recentHistory = messages.slice(-11, -1);
    for (const msg of recentHistory) {
      historyParts.push(`${msg.role === 'user' ? 'User' : 'Assistant'}: ${msg.content}`);
    }
    historyParts.push(`User: ${userContent}`);

    const prompt = systemPrompt + '\n\n' + historyParts.join('\n');

    this.streamToGeneralChat(prompt, () => {
      this.anchorManager.clearCommentsForDocument(docUri);
    });
  }

  private streamToGeneralChat(prompt: string, onComplete?: () => void): void {
    this.postMessage({ type: 'assistantStreaming', partialContent: '' });

    this.activeProcesses.get('__general__')?.kill();

    try {
      const proc = this.claude.streamMessage(
        prompt,
        (partialText) => {
          this.postMessage({ type: 'assistantStreaming', partialContent: partialText });
        },
        (fullText) => {
          this.activeProcesses.delete('__general__');
          const assistantMsg: ThreadMessage = {
            id: generateId(),
            role: 'assistant',
            content: fullText,
            timestamp: Date.now(),
          };
          this.pushMessage(assistantMsg);
          this.postMessage({ type: 'generalReply', message: assistantMsg });
          onComplete?.();
        },
        (error) => {
          this.activeProcesses.delete('__general__');
          this.postMessage({ type: 'error', message: `Claude error: ${error}` });
        },
        this.modelConfig,
      );
      this.activeProcesses.set('__general__', proc);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.postMessage({ type: 'error', message: msg });
    }
  }

  private async handleApplyEdit(msg: { editId: string; content: string; searchText?: string; replaceText?: string; isDelta?: boolean; commentId: string | null }): Promise<void> {
    const { editId } = msg;
    try {
      const editor = vscode.window.activeTextEditor;
      if (!editor || editor.document.languageId !== 'markdown') {
        this.postMessage({ type: 'applyEditResult', editId, success: false, error: 'No active Markdown document' });
        return;
      }
      const uri = editor.document.uri;
      const doc = editor.document;

      if (msg.isDelta && msg.searchText !== undefined && msg.replaceText !== undefined) {
        // Delta: find searchText in document and replace with replaceText
        const docText = doc.getText();
        let idx = docText.indexOf(msg.searchText);

        // Fallback: try trimmed whitespace match
        if (idx === -1) {
          const trimmedSearch = msg.searchText.split('\n').map(l => l.trimEnd()).join('\n');
          const trimmedDoc = docText.split('\n').map(l => l.trimEnd()).join('\n');
          idx = trimmedDoc.indexOf(trimmedSearch);
        }

        if (idx === -1) {
          this.postMessage({ type: 'applyEditResult', editId, success: false, error: 'Could not find the text to replace. The document may have changed.' });
          return;
        }

        const startPos = doc.positionAt(idx);
        const endPos = doc.positionAt(idx + msg.searchText.length);
        const range = new vscode.Range(startPos, endPos);

        const wsEdit = new vscode.WorkspaceEdit();
        wsEdit.replace(uri, range, msg.replaceText);
        const applied = await vscode.workspace.applyEdit(wsEdit);

        this.postMessage({ type: 'applyEditResult', editId, success: applied, error: applied ? undefined : 'VS Code rejected the edit' });
      } else {
        // Legacy full-document replacement
        const range = new vscode.Range(0, 0, doc.lineCount - 1, doc.lineAt(doc.lineCount - 1).text.length);
        const wsEdit = new vscode.WorkspaceEdit();
        wsEdit.replace(uri, range, msg.content);
        const applied = await vscode.workspace.applyEdit(wsEdit);

        this.postMessage({ type: 'applyEditResult', editId, success: applied, error: applied ? undefined : 'VS Code rejected the edit' });
      }
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : String(err);
      this.postMessage({ type: 'applyEditResult', editId, success: false, error: errMsg });
    }
  }

  private async handleApplyAllEdits(edits: Array<{ editId: string; searchText: string; replaceText: string }>): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor || editor.document.languageId !== 'markdown') {
      for (const e of edits) {
        this.postMessage({ type: 'applyEditResult', editId: e.editId, success: false, error: 'No active Markdown document' });
      }
      return;
    }

    const doc = editor.document;
    const uri = doc.uri;
    let docText = doc.getText();

    // Find all match positions first
    const matches: Array<{ edit: typeof edits[0]; idx: number }> = [];
    for (const edit of edits) {
      let idx = docText.indexOf(edit.searchText);
      if (idx === -1) {
        const trimmedSearch = edit.searchText.split('\n').map(l => l.trimEnd()).join('\n');
        const trimmedDoc = docText.split('\n').map(l => l.trimEnd()).join('\n');
        idx = trimmedDoc.indexOf(trimmedSearch);
      }
      if (idx === -1) {
        this.postMessage({ type: 'applyEditResult', editId: edit.editId, success: false, error: 'Could not find the text to replace.' });
      } else {
        matches.push({ edit, idx });
      }
    }

    // Sort by position descending (apply bottom-up to avoid offset shifts)
    matches.sort((a, b) => b.idx - a.idx);

    // Apply all as a single workspace edit
    const wsEdit = new vscode.WorkspaceEdit();
    for (const { edit, idx } of matches) {
      const startPos = doc.positionAt(idx);
      const endPos = doc.positionAt(idx + edit.searchText.length);
      wsEdit.replace(uri, new vscode.Range(startPos, endPos), edit.replaceText);
    }

    const applied = await vscode.workspace.applyEdit(wsEdit);
    for (const { edit } of matches) {
      this.postMessage({ type: 'applyEditResult', editId: edit.editId, success: applied, error: applied ? undefined : 'VS Code rejected the edit' });
    }
  }

  private handleRefineEdit(msg: { editId: string; originalReplace: string; userModifiedReplace: string }): void {
    if (!this.activeDocumentUri) return;

    const userContent = `I've modified your proposed edit. Here's my version:\n\n\`\`\`\n${msg.userModifiedReplace}\n\`\`\`\n\nPlease review my changes and suggest a further improved version as a crab-edit block.`;

    const userMsg: ThreadMessage = {
      id: generateId(),
      role: 'user',
      content: userContent,
      timestamp: Date.now(),
    };
    this.pushMessage(userMsg);

    const editor = vscode.window.activeTextEditor;
    let docText: string | undefined;
    if (editor && editor.document.languageId === 'markdown') {
      docText = editor.document.getText();
    }

    const systemPrompt = buildSystemPrompt({
      mode: 'general',
      documentContent: docText,
    });

    const messages = this.currentMessages;
    const historyParts: string[] = [];
    const recentHistory = messages.slice(-11, -1);
    for (const m of recentHistory) {
      historyParts.push(`${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content}`);
    }
    historyParts.push(`User: ${userContent}`);

    const prompt = systemPrompt + '\n\n' + historyParts.join('\n');
    this.streamToGeneralChat(prompt);
  }

  private getHtmlContent(webview: vscode.Webview): string {
    const styleUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, 'src', 'webview', 'chat.css')
    );
    const scriptUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, 'src', 'webview', 'chat.js')
    );
    const nonce = getNonce();

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy"
    content="default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${nonce}';">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <link rel="stylesheet" href="${styleUri}">
</head>
<body>
  <div id="app">
    <div id="doc-header">
      <span id="doc-filename">No document</span>
      <div id="model-selector">
        <select id="model-select" title="Model"></select>
        <select id="effort-select" title="Effort">
          <option value="low">Low</option>
          <option value="medium">Medium</option>
          <option value="high">High</option>
          <option value="max">Max</option>
        </select>
      </div>
    </div>
    <div id="general-chat">
      <div class="section-label">Chat</div>
      <div id="general-messages"></div>
      <div id="general-input-area" class="input-area">
        <textarea id="general-textarea" placeholder="Ask about this document..." rows="1"></textarea>
        <button id="general-send-btn" class="send-btn">Send</button>
      </div>
    </div>
    <div id="comments-section" class="comments-section hidden">
      <div class="section-label">Pending Comments</div>
      <div id="pending-comments"></div>
      <button id="submit-comments-btn" class="submit-btn">Submit Comments (0)</button>
    </div>
  </div>
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
  }
}

function getNonce(): string {
  let text = '';
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  for (let i = 0; i < 32; i++) {
    text += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return text;
}
