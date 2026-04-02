import * as vscode from 'vscode';
import { SerializedRange, CommentNode } from './types';

export function toVscodeRange(r: SerializedRange): vscode.Range {
  return new vscode.Range(r.startLine, r.startCharacter, r.endLine, r.endCharacter);
}

export function toSerializedRange(r: vscode.Range): SerializedRange {
  return {
    startLine: r.start.line,
    startCharacter: r.start.character,
    endLine: r.end.line,
    endCharacter: r.end.character,
  };
}

function posAfterInsert(insertStart: vscode.Position, text: string): vscode.Position {
  const lines = text.split('\n');
  if (lines.length === 1) {
    return new vscode.Position(insertStart.line, insertStart.character + lines[0].length);
  }
  return new vscode.Position(
    insertStart.line + lines.length - 1,
    lines[lines.length - 1].length
  );
}

/**
 * Adjust an anchor range in response to a single document content change.
 * Returns the adjusted range, or null if the anchor was fully consumed (destroyed).
 */
export function adjustRange(
  anchor: SerializedRange,
  changeRange: vscode.Range,
  insertedText: string
): SerializedRange | null {
  const anchorStart = new vscode.Position(anchor.startLine, anchor.startCharacter);
  const anchorEnd = new vscode.Position(anchor.endLine, anchor.endCharacter);
  const changeStart = changeRange.start;
  const changeEnd = changeRange.end;

  const newLines = insertedText.split('\n');
  const insertedLineCount = newLines.length - 1;
  const deletedLineCount = changeEnd.line - changeStart.line;
  const lineDelta = insertedLineCount - deletedLineCount;

  // Case 1: Change entirely after anchor — no adjustment
  if (changeStart.line > anchor.endLine ||
      (changeStart.line === anchor.endLine && changeStart.character >= anchor.endCharacter)) {
    return anchor;
  }

  // Case 2: Change entirely before anchor — shift
  if (changeEnd.line < anchor.startLine ||
      (changeEnd.line === anchor.startLine && changeEnd.character <= anchor.startCharacter)) {
    let newStartLine = anchor.startLine + lineDelta;
    let newStartChar = anchor.startCharacter;
    let newEndLine = anchor.endLine + lineDelta;
    let newEndChar = anchor.endCharacter;

    if (changeEnd.line === anchor.startLine) {
      if (insertedLineCount === 0) {
        // Single-line change on anchor's start line
        const charDelta = newLines[0].length - (changeEnd.character - changeStart.character);
        newStartChar += charDelta;
        if (anchor.startLine === anchor.endLine) {
          newEndChar += charDelta;
        }
      } else {
        // Multi-line insert ending on anchor's start line
        newStartChar = newLines[newLines.length - 1].length + (anchor.startCharacter - changeEnd.character);
        if (anchor.startLine === anchor.endLine) {
          newEndChar = newStartChar + (anchor.endCharacter - anchor.startCharacter);
        }
      }
    }

    return {
      startLine: newStartLine,
      startCharacter: newStartChar,
      endLine: newEndLine,
      endCharacter: newEndChar,
    };
  }

  // Case 3a: Change fully contains anchor — destroy
  if ((changeStart.line < anchor.startLine ||
       (changeStart.line === anchor.startLine && changeStart.character <= anchor.startCharacter)) &&
      (changeEnd.line > anchor.endLine ||
       (changeEnd.line === anchor.endLine && changeEnd.character >= anchor.endCharacter))) {
    return null;
  }

  // Case 3b: Change overlaps start of anchor
  if ((changeStart.line < anchor.startLine ||
       (changeStart.line === anchor.startLine && changeStart.character < anchor.startCharacter)) &&
      (changeEnd.line > anchor.startLine ||
       (changeEnd.line === anchor.startLine && changeEnd.character > anchor.startCharacter)) &&
      (changeEnd.line < anchor.endLine ||
       (changeEnd.line === anchor.endLine && changeEnd.character < anchor.endCharacter))) {
    const newStart = posAfterInsert(changeStart, insertedText);
    let newEndLine = anchor.endLine + lineDelta;
    let newEndChar = anchor.endCharacter;
    if (changeEnd.line === anchor.endLine) {
      if (insertedLineCount === 0) {
        newEndChar += newLines[0].length - (changeEnd.character - changeStart.character);
      } else {
        newEndChar = newLines[newLines.length - 1].length + (anchor.endCharacter - changeEnd.character);
      }
    }
    return {
      startLine: newStart.line,
      startCharacter: newStart.character,
      endLine: newEndLine,
      endCharacter: newEndChar,
    };
  }

  // Case 3c: Change overlaps end of anchor
  if ((changeStart.line > anchor.startLine ||
       (changeStart.line === anchor.startLine && changeStart.character > anchor.startCharacter)) &&
      (changeStart.line < anchor.endLine ||
       (changeStart.line === anchor.endLine && changeStart.character < anchor.endCharacter)) &&
      (changeEnd.line > anchor.endLine ||
       (changeEnd.line === anchor.endLine && changeEnd.character >= anchor.endCharacter))) {
    return {
      startLine: anchor.startLine,
      startCharacter: anchor.startCharacter,
      endLine: changeStart.line,
      endCharacter: changeStart.character,
    };
  }

  // Case 3d: Change entirely within anchor — expand/shrink anchor end
  if ((changeStart.line > anchor.startLine ||
       (changeStart.line === anchor.startLine && changeStart.character >= anchor.startCharacter)) &&
      (changeEnd.line < anchor.endLine ||
       (changeEnd.line === anchor.endLine && changeEnd.character <= anchor.endCharacter))) {
    let newEndLine = anchor.endLine + lineDelta;
    let newEndChar = anchor.endCharacter;
    if (changeEnd.line === anchor.endLine) {
      if (insertedLineCount === 0 && deletedLineCount === 0) {
        newEndChar += newLines[0].length - (changeEnd.character - changeStart.character);
      } else if (changeStart.line + insertedLineCount === newEndLine) {
        newEndChar = newLines[newLines.length - 1].length + (anchor.endCharacter - changeEnd.character);
      }
    }
    return {
      startLine: anchor.startLine,
      startCharacter: anchor.startCharacter,
      endLine: newEndLine,
      endCharacter: newEndChar,
    };
  }

  return anchor;
}

export interface AnchorAdjustResult {
  modified: string[];
  destroyed: string[];
}

/**
 * Adjusts all anchors for a document based on a text document change event.
 * Content changes are processed in reverse-document order (as VS Code provides them).
 */
export function adjustAnchors(
  comments: Map<string, CommentNode>,
  event: vscode.TextDocumentChangeEvent
): AnchorAdjustResult {
  const docUri = event.document.uri.toString();
  const modified: string[] = [];
  const destroyed: string[] = [];

  for (const [id, comment] of comments) {
    if (comment.documentUri !== docUri) continue;

    let currentRange: SerializedRange | null = comment.range;

    // VS Code provides contentChanges in reverse document order
    for (const change of event.contentChanges) {
      if (currentRange === null) break;
      currentRange = adjustRange(currentRange, change.range, change.text);
    }

    if (currentRange === null) {
      destroyed.push(id);
    } else if (
      currentRange.startLine !== comment.range.startLine ||
      currentRange.startCharacter !== comment.range.startCharacter ||
      currentRange.endLine !== comment.range.endLine ||
      currentRange.endCharacter !== comment.range.endCharacter
    ) {
      comment.range = currentRange;
      comment.updatedAt = Date.now();
      modified.push(id);
    }
  }

  return { modified, destroyed };
}
