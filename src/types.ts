export interface SerializedRange {
  startLine: number;
  startCharacter: number;
  endLine: number;
  endCharacter: number;
}

export interface ThreadMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: number;
}

export interface ModelOption {
  alias: string;        // CLI alias or full model ID, passed to --model
  displayLabel: string; // e.g., "Opus 4.6 (200K)"
}

export interface ModelConfig {
  modelAlias: string;   // CLI alias or model ID to pass to --model
  effort: 'low' | 'medium' | 'high' | 'max';
}

export interface CommentNode {
  id: string;
  documentUri: string;
  range: SerializedRange;
  selectedText: string;
  userComment: string;
  createdAt: number;
  updatedAt: number;
  isActive: boolean;
}

// Extension Host -> Webview
export type ExtToWebviewMessage =
  | { type: 'pendingComments'; comments: CommentNode[] }
  | { type: 'assistantStreaming'; partialContent: string }
  | { type: 'error'; message: string }
  | { type: 'allGeneralMessages'; messages: ThreadMessage[] }
  | { type: 'generalReply'; message: ThreadMessage }
  | { type: 'applyEditResult'; editId: string; success: boolean; error?: string }
  | { type: 'documentChanged'; uri: string | null; fileName: string | null }
  | { type: 'modelConfig'; config: ModelConfig }
  | { type: 'availableModels'; models: ModelOption[] };

// Webview -> Extension Host
export type WebviewToExtMessage =
  | { type: 'ready' }
  | { type: 'removeComment'; commentId: string }
  | { type: 'navigateToAnchor'; commentId: string }
  | { type: 'sendGeneralMessage'; content: string }
  | { type: 'submitComments' }
  | { type: 'updateComment'; commentId: string; userComment: string }
  | { type: 'applyEdit'; editId: string; content: string; searchText?: string; replaceText?: string; isDelta?: boolean; commentId: string | null }
  | { type: 'applyAllEdits'; edits: Array<{ editId: string; searchText: string; replaceText: string }> }
  | { type: 'setModelConfig'; config: ModelConfig }
  | { type: 'refineEdit'; editId: string; originalReplace: string; userModifiedReplace: string };
