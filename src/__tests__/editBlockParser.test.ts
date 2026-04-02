import { describe, it, expect } from 'vitest';
import { parseEditBlocks } from '../editBlockParser';

describe('parseEditBlocks', () => {
  it('returns empty array when no edit blocks', () => {
    expect(parseEditBlocks('Hello world\nNo code here')).toEqual([]);
  });

  it('parses a single complete block', () => {
    const text = 'before\n```crab-edit\ncontent line\n```\nafter';
    const blocks = parseEditBlocks(text);
    expect(blocks).toHaveLength(1);
    expect(blocks[0].content).toBe('content line');
    expect(blocks[0].isComplete).toBe(true);
  });

  it('parses incomplete block (no closing fence)', () => {
    const text = '```crab-edit\ncontent here';
    const blocks = parseEditBlocks(text);
    expect(blocks).toHaveLength(1);
    expect(blocks[0].content).toBe('content here');
    expect(blocks[0].isComplete).toBe(false);
  });

  it('parses multiple blocks', () => {
    const text = '```crab-edit\nfirst\n```\nsome text\n```crab-edit\nsecond\n```';
    const blocks = parseEditBlocks(text);
    expect(blocks).toHaveLength(2);
    expect(blocks[0].content).toBe('first');
    expect(blocks[1].content).toBe('second');
    expect(blocks[0].startOffset).toBeLessThan(blocks[1].startOffset);
  });

  it('ignores non-crab code blocks', () => {
    const text = '```javascript\nconst x = 1;\n```';
    expect(parseEditBlocks(text)).toEqual([]);
  });

  it('handles empty block', () => {
    const text = '```crab-edit\n```';
    const blocks = parseEditBlocks(text);
    expect(blocks).toHaveLength(1);
    expect(blocks[0].content).toBe('');
    expect(blocks[0].isComplete).toBe(true);
  });

  it('preserves multi-line content', () => {
    const text = '```crab-edit\nline 1\nline 2\nline 3\nline 4\nline 5\n```';
    const blocks = parseEditBlocks(text);
    expect(blocks).toHaveLength(1);
    expect(blocks[0].content).toBe('line 1\nline 2\nline 3\nline 4\nline 5');
  });

  it('tracks offsets correctly', () => {
    const prefix = 'hello\n'; // 6 chars
    const text = prefix + '```crab-edit\ncontent\n```';
    const blocks = parseEditBlocks(text);
    expect(blocks[0].startOffset).toBe(prefix.length);
  });

  it('generates ID from startOffset', () => {
    const text = '```crab-edit\nhi\n```';
    const blocks = parseEditBlocks(text);
    expect(blocks[0].id).toBe('edit-0');
  });

  it('closes block on fence with trailing space', () => {
    const text = '```crab-edit\ncontent\n``` ';
    const blocks = parseEditBlocks(text);
    expect(blocks).toHaveLength(1);
    expect(blocks[0].isComplete).toBe(true);
  });
});
