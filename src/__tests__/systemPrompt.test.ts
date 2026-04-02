import { describe, it, expect } from 'vitest';
import { buildSystemPrompt } from '../systemPrompt';

describe('buildSystemPrompt', () => {
  it('general mode without document', () => {
    const result = buildSystemPrompt({ mode: 'general' });
    expect(result).toContain('You are Crab');
    expect(result).toContain('General Chat');
    expect(result).not.toContain('```markdown');
  });

  it('general mode with document content', () => {
    const result = buildSystemPrompt({
      mode: 'general',
      documentContent: '# Title\n\nSome text',
    });
    expect(result).toContain('```markdown');
    expect(result).toContain('# Title');
    expect(result).toContain('Some text');
  });

  it('comment-batch mode with 1 comment', () => {
    const result = buildSystemPrompt({
      mode: 'comment-batch',
      commentBatch: [{
        lineRange: { start: 5, end: 7 },
        selectedText: 'some selected text',
        userComment: 'improve this',
      }],
      documentContent: '# Doc',
    });
    expect(result).toContain('Comment 1');
    expect(result).toContain('lines 5-7');
    expect(result).toContain('some selected text');
    expect(result).toContain('improve this');
    expect(result).toContain('Comment Review');
  });

  it('comment-batch mode with 3 comments', () => {
    const batch = Array.from({ length: 3 }, (_, i) => ({
      lineRange: { start: i * 10, end: i * 10 + 5 },
      selectedText: `text ${i + 1}`,
      userComment: `comment ${i + 1}`,
    }));
    const result = buildSystemPrompt({
      mode: 'comment-batch',
      commentBatch: batch,
    });
    expect(result).toContain('Comment 1');
    expect(result).toContain('Comment 2');
    expect(result).toContain('Comment 3');
    expect(result).toContain('3 comment(s)');
  });

  it('truncates documents over 50k chars', () => {
    const longDoc = 'x'.repeat(60000);
    const result = buildSystemPrompt({
      mode: 'general',
      documentContent: longDoc,
    });
    expect(result).toContain('(truncated)');
    // The document content should be cut, so the full 60k should not appear
    expect(result.length).toBeLessThan(60000);
  });

  it('empty comment batch falls through to general context', () => {
    const result = buildSystemPrompt({
      mode: 'comment-batch',
      commentBatch: [],
    });
    expect(result).toContain('General Chat');
    expect(result).not.toContain('Comment Review');
  });

  it('always contains crab-edit instructions', () => {
    const general = buildSystemPrompt({ mode: 'general' });
    const batch = buildSystemPrompt({
      mode: 'comment-batch',
      commentBatch: [{
        lineRange: { start: 1, end: 2 },
        selectedText: 'text',
        userComment: 'fix',
      }],
    });
    expect(general).toContain('crab-edit');
    expect(batch).toContain('crab-edit');
  });
});
