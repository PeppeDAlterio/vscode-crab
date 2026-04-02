import * as vscode from 'vscode';
import { CommentNode } from './types';

const STORAGE_KEY = 'crab.commentAnchors';

export class PersistenceService {
  private saveTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(private workspaceState: vscode.Memento) {}

  load(): Map<string, CommentNode> {
    const raw = this.workspaceState.get<Record<string, CommentNode>>(STORAGE_KEY, {});
    return new Map(Object.entries(raw));
  }

  save(comments: Map<string, CommentNode>): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
    }
    this.saveTimer = setTimeout(() => {
      const raw = Object.fromEntries(comments.entries());
      this.workspaceState.update(STORAGE_KEY, raw);
    }, 300);
  }

  saveImmediate(comments: Map<string, CommentNode>): Thenable<void> {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = undefined;
    }
    const raw = Object.fromEntries(comments.entries());
    return this.workspaceState.update(STORAGE_KEY, raw);
  }

  clear(): Thenable<void> {
    return this.workspaceState.update(STORAGE_KEY, undefined);
  }
}
