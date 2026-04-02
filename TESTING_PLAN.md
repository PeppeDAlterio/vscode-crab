# Crab Testing Plan

> **Maintenance Notice**
> Update this document when:
> - Adding new modules, commands, or message types
> - Changing anchor tracking algorithm or edit block parsing
> - Modifying system prompt structure
> - Adding new test files or fixtures
> - Changing the webview messaging protocol

## Overview

Crab is a VS Code extension (~2000 lines across 9 TypeScript files + 1 JS webview). Testing strategy:

- **Unit tests** (vitest): Pure logic modules — `editBlockParser`, `AnchorTracker`, `systemPrompt`
- **Integration tests** (@vscode/test-electron, future): VS Code API-dependent modules — `PersistenceService`, `CommentAnchorManager`, `extension.ts`

---

## How to Write Tests

### Unit Tests (vitest)

**When to add a unit test:**
- Testing a pure function with no VS Code API dependency
- Testing an algorithm or calculation
- Testing edge cases and boundary conditions
- Testing error handling in pure code

**Location:** `src/__tests__/<module>.test.ts`
**Run:** `npm run test:unit`

**Test file structure:**
```typescript
import { describe, it, expect } from 'vitest';
import { functionToTest } from '../module';

// Helpers for creating test data
function createTestInput() { ... }

describe('functionToTest', () => {
  describe('happy path', () => { ... });
  describe('edge cases', () => { ... });
});
```

**Mock patterns:**

| Dependency | When to Mock | Example |
|------------|--------------|---------|
| `vscode.Range/Position` | AnchorTracker unit tests | Aliased via vitest config to `src/__tests__/mocks/vscode.ts` |
| `vscode.TextDocumentChangeEvent` | adjustAnchors tests | Construct minimal object matching interface |
| `child_process` | ClaudeService tests (future) | Mock `spawn`/`execSync` |
| `vscode.Memento` | PersistenceService integration | Use real workspaceState in Extension Host |

### Integration Tests (@vscode/test-electron)

**When to add an integration test:**
- Testing code that requires a real VS Code editor
- Testing decoration rendering
- Testing command registration and execution
- Testing webview lifecycle

**Location:** `src/__tests__/integration/<module>.test.ts`
**Run:** `npm run test:integration` (requires @vscode/test-electron setup)

---

## 1. Edit Block Parser Tests (`src/__tests__/editBlockParser.test.ts`)

| # | Test Case | Input | Expected Outcome | Mock |
|---|-----------|-------|------------------|------|
| 1 | No edit blocks | Plain text | `[]` | None |
| 2 | Single complete block | Open + content + close fence | 1 block, `isComplete: true` | None |
| 3 | Incomplete block (no close) | Open + content, no close fence | 1 block, `isComplete: false` | None |
| 4 | Multiple blocks | 2 crab-edit blocks | 2 blocks, correct offsets | None |
| 5 | Non-crab code block | ` ```javascript ``` ` | `[]` | None |
| 6 | Empty block | Open + close, no content | 1 block, content = `""` | None |
| 7 | Multi-line content | 5 lines inside block | Content preserves newlines | None |
| 8 | Offset tracking | Text before + block | `startOffset` matches prefix length | None |
| 9 | ID = `edit-{startOffset}` | Block at offset 0 | `id === "edit-0"` | None |
| 10 | Close fence trailing space | ` ``` ` with space | Block is closed | None |

---

## 2. Anchor Tracker Tests — adjustRange (`src/__tests__/anchorTracker.test.ts`)

| # | Test Case | Input | Expected Outcome | Mock |
|---|-----------|-------|------------------|------|
| 1 | Change after anchor | Change at L5, anchor L1-L3 | Anchor unchanged | vscode.Range |
| 2 | Change starts at anchor end | Change at L5 C10, anchor L5 C0-C10 | Anchor unchanged | vscode.Range |
| 3 | Change before (different line) | Insert newline at L5, anchor L10-L12 | Lines shift down by 1 | vscode.Range |
| 4 | Change before (same line, single-line) | Insert "abc" at L5 C0, anchor L5 C10-C20 | Chars shift right by 3 | vscode.Range |
| 5 | Multi-line insert before same line | Insert "a\nb" at L5 C5, anchor L5 C10-C20 | Line incremented, char recalculated | vscode.Range |
| 6 | Replace before same line | Replace C2-C5 with "xy", anchor L5 C10 | Char shifts by -1 | vscode.Range |
| 7 | Change fully contains anchor | Change L4-L6, anchor L5 C0-C10 | Returns `null` (destroyed) | vscode.Range |
| 8 | Exact bounds delete = destroy | Change exactly L5 C0-C10, anchor L5 C0-C10 | Returns `null` | vscode.Range |
| 9 | Overlap start of anchor | Change L3-L6, anchor L5-L8 | Start moves to end of insert | vscode.Range |
| 10 | Overlap end of anchor | Change L7-L10, anchor L5-L8 | End truncated to change start | vscode.Range |
| 11 | Within anchor: multi-line insert | Insert 3 lines at L7, anchor L5-L10 | End extends by 3 lines | vscode.Range |
| 12 | Within anchor: delete lines | Delete L7-L9, anchor L5-L10 | End shrinks by 2 lines | vscode.Range |
| 13 | Within anchor: same-line replace | Replace C5-C8 with "abcde", anchor L5 C0-C20 | End char adjusted (+2) | vscode.Range |

---

## 3. Anchor Tracker Tests — adjustAnchors (`src/__tests__/anchorTracker.test.ts`)

| # | Test Case | Input | Expected Outcome | Mock |
|---|-----------|-------|------------------|------|
| 14 | Multiple anchors, change affects subset | 3 comments, change at L3 | Only affected anchors in `modified` | TextDocumentChangeEvent |
| 15 | Destroy one, shift another | 2 comments, change covers first | First in `destroyed`, second in `modified` | TextDocumentChangeEvent |
| 16 | Different document ignored | Comments for doc A, event for doc B | Empty `modified` and `destroyed` | TextDocumentChangeEvent |

---

## 4. Anchor Tracker Tests — serialization (`src/__tests__/anchorTracker.test.ts`)

| # | Test Case | Input | Expected Outcome | Mock |
|---|-----------|-------|------------------|------|
| 17 | Round-trip identity | SerializedRange -> vscode.Range -> back | Identical to original | vscode.Range |

---

## 5. System Prompt Tests (`src/__tests__/systemPrompt.test.ts`)

| # | Test Case | Input | Expected Outcome | Mock |
|---|-----------|-------|------------------|------|
| 1 | General mode, no document | `{ mode: 'general' }` | Contains identity + "General Chat", no doc block | None |
| 2 | General mode, with document | Document content provided | Contains markdown fence with document | None |
| 3 | Comment-batch, 1 comment | 1 batch entry | Contains "Comment 1", line range, selected text | None |
| 4 | Comment-batch, 3 comments | 3 batch entries | Contains Comment 1, 2, 3 + "3 comment(s)" | None |
| 5 | Document truncation at 50k | 60k char document | Contains "(truncated)", output < 60k | None |
| 6 | Empty batch = general | `commentBatch: []` | Contains "General Chat", not "Comment Review" | None |
| 7 | Always has crab-edit instructions | Any mode | Contains "crab-edit" | None |

---

## 6. PersistenceService Tests (integration, future)

| # | Test Case | Input | Expected Outcome | Mock |
|---|-----------|-------|------------------|------|
| 1 | Load from empty state | No prior data | Returns empty Map | Real workspaceState |
| 2 | Save then load | Save 2 comments | Returns Map with 2 entries | Real workspaceState |
| 3 | Debounced save coalesces | save() 5x in 100ms | workspaceState.update called once after 300ms | Real workspaceState |
| 4 | saveImmediate bypasses debounce | saveImmediate() | Immediate write, timer cleared | Real workspaceState |
| 5 | clear() removes all | clear() after save | load() returns empty Map | Real workspaceState |

---

## 7. CommentAnchorManager Tests (integration, future)

| # | Test Case | Input | Expected Outcome | Mock |
|---|-----------|-------|------------------|------|
| 1 | addComment creates node | Editor with selection | Comment in map, event fired, decorations refreshed | Real editor |
| 2 | removeComment deletes | Existing comment ID | Comment removed, event fired | Real editor |
| 3 | getCommentsForDocument filters | 3 comments across 2 docs | Returns only queried doc's comments | Real workspaceState |
| 4 | handleDocumentChange adjusts | Type text before comment | Comment range shifts | Real editor |
| 5 | handleDocumentChange destroys | Delete text containing comment | Comment removed, event fired | Real editor |
| 6 | clearCommentsForDocument | 2 on doc, 1 on other | Only doc's comments removed | Real workspaceState |
| 7 | updateUserComment | Update comment text | Comment updated, persisted | Real workspaceState |

---

## 8. ClaudeService Tests (future)

| # | Test Case | Input | Expected Outcome | Mock |
|---|-----------|-------|------------------|------|
| 1 | findClaude caches path | Call twice | `execSync` called once | `child_process.execSync` |
| 2 | findClaude throws if missing | `which` fails | Error with install instructions | `child_process.execSync` |
| 3 | streamMessage parses NDJSON | Simulated stdout | onChunk called with accumulated text | `child_process.spawn` |

---

## 9. Boundary Conditions (cross-cutting)

| # | Test Case | Location | Input | Expected |
|---|-----------|----------|-------|----------|
| 1 | Doc exactly 50k chars | systemPrompt.test.ts | 50000-char doc | No "(truncated)" |
| 2 | Doc 50001 chars | systemPrompt.test.ts | 50001-char doc | "(truncated)" present |
| 3 | Anchor start == change end | anchorTracker.test.ts | Touching boundary | No adjustment (after case) |
| 4 | Zero-length anchor | anchorTracker.test.ts | start == end | Destroyed by overlapping change |
| 5 | Empty string insert (pure delete) | anchorTracker.test.ts | insertedText = "" | Lines shrink correctly |

---

## Test Infrastructure

### Files

```
src/__tests__/
├── mocks/
│   └── vscode.ts              # Position, Range, Uri mocks
├── editBlockParser.test.ts     # 10 tests
├── anchorTracker.test.ts       # 17 tests
└── systemPrompt.test.ts        # 7 tests
```

### Configuration

- **vitest.config.ts** — aliases `vscode` to mock, includes `src/__tests__/**/*.test.ts`, excludes `integration/`
- **tsconfig.json** — no changes needed (vitest uses its own transpilation)
