# Crab — Development Guide

VS Code extension: AI-native Markdown IDE with contextual commenting powered by Claude. Users highlight text, attach comments, and submit them to Claude for batch review — or chat freely in the sidebar. Comments track their position as the document is edited via anchor tracking.

## Architecture

**Extension Host** (TypeScript, CommonJS, ES2022 target):

| File | Role |
|------|------|
| `extension.ts` | Activation, command registration, event wiring |
| `CommentAnchorManager.ts` | Owns `Map<id, CommentNode>`, decorations, persistence, fires events |
| `AnchorTracker.ts` | Pure functions: `adjustRange()` (5 cases), `adjustAnchors()`, serialization helpers |
| `ChatViewProvider.ts` | Webview lifecycle, message routing, Claude orchestration, model selection |
| `ClaudeService.ts` | Spawns `claude` CLI, streaming (NDJSON) + non-streaming modes, model discovery |
| `systemPrompt.ts` | Builds system prompts for general-chat and comment-batch modes |
| `editBlockParser.ts` | Parses `` ```crab-edit `` fenced code blocks |
| `PersistenceService.ts` | Debounced save/load of comments to `workspaceState` |
| `types.ts` | Shared interfaces: `CommentNode`, `ThreadMessage`, `ExtToWebviewMessage`, `WebviewToExtMessage`, `ModelConfig`, `ModelOption` |

**Webview** (plain JS + CSS, runs in sandboxed iframe):

| File | Role |
|------|------|
| `src/webview/chat.js` | UI rendering, edit block display, postMessage handling |
| `src/webview/chat.css` | VS Code theme-aware styling via CSS variables |

## Key Patterns

### Extension <-> Webview Boundary
- Typed message unions: `ExtToWebviewMessage` (host->webview), `WebviewToExtMessage` (webview->host)
- CSP enforced: nonce-based script loading, no inline styles
- `chat.js` is plain JS with `@ts-nocheck` — it **duplicates** `parseEditBlocks` logic locally (cannot import TS modules)

### Anchor Tracking (`AnchorTracker.ts`)
- `adjustRange()` handles: after (no-op), before (shift), fully-contains (destroy → null), overlap-start, overlap-end, within (expand/shrink)
- VS Code provides `contentChanges` in reverse document order — processed sequentially
- `adjustAnchors()` iterates all comments, applying each content change
- 150ms debounced decoration refresh after document changes

### Claude Interaction (`ClaudeService.ts`)
- `findClaude()` uses `which claude` with memoization; throws if not found
- Streaming: `--print --output-format stream-json --verbose`, parses NDJSON lines
- Non-streaming: `--print --output-format json`, returns parsed `result`
- Model discovery: probes CLI with each alias (`sonnet`, `opus`, `haiku`, `claude-opus-4-6[1m]`)
- Active processes tracked by key (`'__general__'`), killed on new request

### Persistence
- Comments: `PersistenceService` → `workspaceState` key `crab.commentAnchors`, 300ms debounced writes
- Chat history: `ChatViewProvider` → `workspaceState` key `crab.documentChats`, per-document thread arrays
- Model config: `workspaceState` key `crab.modelConfig`

### ID Generation
```typescript
`${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`
```
Duplicated in `CommentAnchorManager.ts` and `ChatViewProvider.ts`.

## Build & Run

```sh
npm install
npm run compile   # tsc one-shot
npm run watch     # tsc --watch
npm test          # vitest unit tests
```

Press F5 in VS Code to launch Extension Development Host.

## Conventions

- Zero runtime dependencies — only devDeps: `@types/vscode`, `@types/node`, `typescript`, `vitest`
- CommonJS output (`"module": "commonjs"`), target ES2022
- Strict TypeScript
- Events via `vscode.EventEmitter` pattern (`onCommentChanged`, `onCommentRemoved`)
- Webview assets loaded from `src/webview/` at runtime (not `out/`) — critical for `.vscodeignore`

## Watch Out For

- `chat.js` duplicates `editBlockParser` logic — changes to the parser must be mirrored manually
- `handleApplyEdit` supports both full-document replacement (legacy) and delta search-replace mode
- System prompt truncates documents > 50,000 chars
- Tab close triggers async Keep/Discard prompt for pending comments
- `ClaudeService.findClaude()` throws synchronously if CLI is missing — callers must handle this
- Chat history includes last 10 messages (`.slice(-11, -1)`) for context window management
