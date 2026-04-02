import * as vscode from 'vscode';
import * as path from 'path';
import { CommentAnchorManager } from './CommentAnchorManager';
import { ChatViewProvider } from './ChatViewProvider';

export function activate(context: vscode.ExtensionContext): void {
  const anchorManager = new CommentAnchorManager(context);

  const chatProvider = new ChatViewProvider(context.extensionUri, anchorManager, context.workspaceState);
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(ChatViewProvider.viewType, chatProvider)
  );

  // Add Comment command
  context.subscriptions.push(
    vscode.commands.registerTextEditorCommand('crab.addComment', async (editor) => {
      const selection = editor.selection;
      if (selection.isEmpty) {
        vscode.window.showWarningMessage('Select text to add a Crab comment.');
        return;
      }

      const userComment = await vscode.window.showInputBox({
        prompt: 'Enter your comment or question about this selection',
        placeHolder: 'e.g., "Improve the tone of this paragraph"',
      });
      if (userComment === undefined) return;

      anchorManager.addComment(editor, selection, userComment || '');
    })
  );

  // Remove Comment command
  context.subscriptions.push(
    vscode.commands.registerCommand('crab.removeComment', (commentId: string) => {
      anchorManager.removeComment(commentId);
    })
  );

  // Track document changes for Moving Anchor
  context.subscriptions.push(
    vscode.workspace.onDidChangeTextDocument((event) => {
      anchorManager.handleDocumentChange(event);
    })
  );

  // Refresh decorations + switch document context on editor switch
  context.subscriptions.push(
    vscode.window.onDidChangeActiveTextEditor((editor) => {
      if (editor) {
        anchorManager.refreshDecorations(editor);
      }
      const uri = (editor && editor.document.languageId === 'markdown')
        ? editor.document.uri.toString()
        : null;
      chatProvider.setActiveDocument(uri);
    })
  );

  // Handle tab close — prompt to keep or discard WIP comments
  context.subscriptions.push(
    vscode.window.tabGroups.onDidChangeTabs(async (event) => {
      for (const closedTab of event.closed) {
        if (closedTab.input instanceof vscode.TabInputText) {
          const closedUri = closedTab.input.uri.toString();
          if (anchorManager.hasCommentsForDocument(closedUri)) {
            const basename = path.basename(closedTab.input.uri.fsPath);
            const choice = await vscode.window.showWarningMessage(
              `"${basename}" has pending Crab comments. Keep for later or discard?`,
              'Keep',
              'Discard',
            );
            if (choice === 'Discard') {
              anchorManager.clearCommentsForDocument(closedUri);
            }
          }
        }
      }
    })
  );

  // Apply decorations + set initial document context on activation
  if (vscode.window.activeTextEditor) {
    anchorManager.refreshDecorations(vscode.window.activeTextEditor);
    if (vscode.window.activeTextEditor.document.languageId === 'markdown') {
      chatProvider.setActiveDocument(vscode.window.activeTextEditor.document.uri.toString());
    }
  }
}

export function deactivate(): void {}
