import { describe, it, expect } from 'vitest';
import { Range } from 'vscode';
import { adjustRange, adjustAnchors, toSerializedRange, toVscodeRange } from '../AnchorTracker';
import { SerializedRange, CommentNode } from '../types';

// Helper to create a SerializedRange concisely
function sr(startLine: number, startChar: number, endLine: number, endChar: number): SerializedRange {
  return { startLine, startCharacter: startChar, endLine, endCharacter: endChar };
}

// Helper to create a minimal CommentNode for adjustAnchors tests
function makeComment(id: string, docUri: string, range: SerializedRange): CommentNode {
  return {
    id,
    documentUri: docUri,
    range,
    selectedText: '',
    userComment: '',
    createdAt: 0,
    updatedAt: 0,
    isActive: true,
  };
}

describe('adjustRange', () => {
  describe('Case 1: change entirely after anchor', () => {
    it('leaves anchor unchanged', () => {
      const anchor = sr(1, 0, 3, 10);
      const changeRange = new Range(5, 0, 5, 5);
      const result = adjustRange(anchor, changeRange, 'new text');
      expect(result).toEqual(anchor);
    });

    it('leaves anchor unchanged when change starts at anchor end', () => {
      const anchor = sr(5, 0, 5, 10);
      const changeRange = new Range(5, 10, 5, 15);
      const result = adjustRange(anchor, changeRange, 'x');
      expect(result).toEqual(anchor);
    });
  });

  describe('Case 2: change entirely before anchor', () => {
    it('shifts anchor down on different-line insert', () => {
      const anchor = sr(10, 5, 12, 20);
      // Insert a newline at line 5
      const changeRange = new Range(5, 0, 5, 0);
      const result = adjustRange(anchor, changeRange, '\n');
      expect(result).not.toBeNull();
      expect(result!.startLine).toBe(11);
      expect(result!.endLine).toBe(13);
      expect(result!.startCharacter).toBe(5);
      expect(result!.endCharacter).toBe(20);
    });

    it('shifts anchor right on same-line single-line insert', () => {
      const anchor = sr(5, 10, 5, 20);
      // Insert 3 chars at C0 on the same line
      const changeRange = new Range(5, 0, 5, 0);
      const result = adjustRange(anchor, changeRange, 'abc');
      expect(result).not.toBeNull();
      expect(result!.startLine).toBe(5);
      expect(result!.startCharacter).toBe(13);
      expect(result!.endCharacter).toBe(23);
    });

    it('handles multi-line insert ending on anchor start line', () => {
      const anchor = sr(5, 10, 5, 20);
      // Insert "a\nb" at L5 C5 (before anchor)
      const changeRange = new Range(5, 5, 5, 5);
      const result = adjustRange(anchor, changeRange, 'a\nb');
      expect(result).not.toBeNull();
      // Start shifts to new line: line 5+1=6, char = len("b") + (10-5) = 1+5=6
      expect(result!.startLine).toBe(6);
      expect(result!.startCharacter).toBe(6);
      // Single-line anchor: endChar = startChar + (20-10) = 16
      expect(result!.endLine).toBe(6);
      expect(result!.endCharacter).toBe(16);
    });

    it('handles replace before anchor on same line', () => {
      const anchor = sr(5, 10, 5, 20);
      // Replace C2-C5 with "xy" (delete 3 chars, insert 2 => net -1)
      const changeRange = new Range(5, 2, 5, 5);
      const result = adjustRange(anchor, changeRange, 'xy');
      expect(result).not.toBeNull();
      expect(result!.startCharacter).toBe(9);
      expect(result!.endCharacter).toBe(19);
    });
  });

  describe('Case 3a: change fully contains anchor (destroy)', () => {
    it('returns null when change encompasses anchor', () => {
      const anchor = sr(5, 0, 5, 10);
      const changeRange = new Range(4, 0, 6, 0);
      expect(adjustRange(anchor, changeRange, '')).toBeNull();
    });

    it('returns null when change exactly matches anchor bounds', () => {
      const anchor = sr(5, 0, 5, 10);
      const changeRange = new Range(5, 0, 5, 10);
      expect(adjustRange(anchor, changeRange, '')).toBeNull();
    });
  });

  describe('Case 3b: change overlaps start of anchor', () => {
    it('moves anchor start to end of insert', () => {
      const anchor = sr(5, 0, 8, 10);
      // Change at L3-L6 replaces with "replacement"
      const changeRange = new Range(3, 0, 6, 0);
      const result = adjustRange(anchor, changeRange, 'replacement');
      expect(result).not.toBeNull();
      // New start = posAfterInsert(L3:C0, "replacement") = L3:C11
      expect(result!.startLine).toBe(3);
      expect(result!.startCharacter).toBe(11);
    });
  });

  describe('Case 3c: change overlaps end of anchor', () => {
    it('truncates anchor end to change start', () => {
      const anchor = sr(5, 0, 8, 10);
      const changeRange = new Range(7, 5, 10, 0);
      const result = adjustRange(anchor, changeRange, 'x');
      expect(result).not.toBeNull();
      expect(result!.startLine).toBe(5);
      expect(result!.startCharacter).toBe(0);
      expect(result!.endLine).toBe(7);
      expect(result!.endCharacter).toBe(5);
    });
  });

  describe('Case 3d: change entirely within anchor', () => {
    it('expands anchor on multi-line insert', () => {
      const anchor = sr(5, 0, 10, 20);
      // Insert 3 new lines at L7
      const changeRange = new Range(7, 0, 7, 0);
      const result = adjustRange(anchor, changeRange, 'a\nb\nc\n');
      expect(result).not.toBeNull();
      expect(result!.startLine).toBe(5);
      expect(result!.startCharacter).toBe(0);
      // 3 newlines inserted = lineDelta +3
      expect(result!.endLine).toBe(13);
    });

    it('shrinks anchor on delete within', () => {
      const anchor = sr(5, 0, 10, 20);
      // Delete lines 7-8
      const changeRange = new Range(7, 0, 9, 0);
      const result = adjustRange(anchor, changeRange, '');
      expect(result).not.toBeNull();
      expect(result!.startLine).toBe(5);
      expect(result!.endLine).toBe(8);
    });

    it('adjusts end char on same-line replace within', () => {
      const anchor = sr(5, 0, 5, 20);
      // Replace C5-C8 with "abcde" (+2 chars)
      const changeRange = new Range(5, 5, 5, 8);
      const result = adjustRange(anchor, changeRange, 'abcde');
      expect(result).not.toBeNull();
      expect(result!.endCharacter).toBe(22);
    });
  });
});

describe('adjustAnchors', () => {
  const DOC_URI = 'file:///test.md';

  // Helper to create a mock TextDocumentChangeEvent
  function makeEvent(
    docUri: string,
    changes: Array<{ range: Range; text: string }>,
  ) {
    return {
      document: { uri: { toString: () => docUri } },
      contentChanges: changes.map(c => ({
        range: c.range,
        text: c.text,
        rangeOffset: 0,
        rangeLength: 0,
      })),
      reason: undefined,
    } as any;
  }

  it('modifies only affected anchors', () => {
    const comments = new Map<string, CommentNode>();
    comments.set('a', makeComment('a', DOC_URI, sr(1, 0, 1, 10)));
    comments.set('b', makeComment('b', DOC_URI, sr(5, 0, 5, 10)));
    comments.set('c', makeComment('c', DOC_URI, sr(10, 0, 10, 10)));

    // Insert at line 3 — affects b and c but not a
    const event = makeEvent(DOC_URI, [
      { range: new Range(3, 0, 3, 0), text: '\n' },
    ]);

    const result = adjustAnchors(comments, event);
    expect(result.destroyed).toEqual([]);
    expect(result.modified).toContain('b');
    expect(result.modified).toContain('c');
    expect(result.modified).not.toContain('a');
  });

  it('destroys one anchor and shifts another', () => {
    const comments = new Map<string, CommentNode>();
    comments.set('a', makeComment('a', DOC_URI, sr(5, 0, 5, 10)));
    comments.set('b', makeComment('b', DOC_URI, sr(10, 0, 10, 10)));

    // Delete lines 4-6 — destroys a, shifts b
    const event = makeEvent(DOC_URI, [
      { range: new Range(4, 0, 7, 0), text: '' },
    ]);

    const result = adjustAnchors(comments, event);
    expect(result.destroyed).toContain('a');
    expect(result.modified).toContain('b');
    expect(comments.get('b')!.range.startLine).toBe(7);
  });

  it('ignores changes to a different document', () => {
    const comments = new Map<string, CommentNode>();
    comments.set('a', makeComment('a', DOC_URI, sr(5, 0, 5, 10)));

    const event = makeEvent('file:///other.md', [
      { range: new Range(5, 0, 5, 10), text: '' },
    ]);

    const result = adjustAnchors(comments, event);
    expect(result.destroyed).toEqual([]);
    expect(result.modified).toEqual([]);
  });
});

describe('serialization round-trip', () => {
  it('toSerializedRange -> toVscodeRange -> toSerializedRange is identity', () => {
    const original: SerializedRange = {
      startLine: 3,
      startCharacter: 7,
      endLine: 10,
      endCharacter: 15,
    };
    const vscRange = toVscodeRange(original);
    const roundTripped = {
      startLine: vscRange.start.line,
      startCharacter: vscRange.start.character,
      endLine: vscRange.end.line,
      endCharacter: vscRange.end.character,
    };
    expect(roundTripped).toEqual(original);
  });
});
