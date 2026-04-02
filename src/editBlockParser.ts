export interface EditBlock {
  id: string;
  content: string;         // raw content between fences
  searchText: string;      // text between <<<SEARCH and ===
  replaceText: string;     // text between === and >>>REPLACE
  startOffset: number;
  endOffset: number;
  isComplete: boolean;
  isDelta: boolean;        // true if SEARCH/REPLACE markers found
}

const OPEN_FENCE = /^```crab-edit\s*$/;
const CLOSE_FENCE = /^```\s*$/;

/**
 * Parse the internal SEARCH/REPLACE structure from raw edit block content.
 * Returns { searchText, replaceText, isDelta } or isDelta: false if markers not found.
 */
function parseDeltaContent(content: string): { searchText: string; replaceText: string; isDelta: boolean } {
  const lines = content.split('\n');
  let state: 'before' | 'search' | 'replace' | 'done' = 'before';
  const searchLines: string[] = [];
  const replaceLines: string[] = [];

  for (const line of lines) {
    switch (state) {
      case 'before':
        if (line.trim() === '<<<SEARCH') {
          state = 'search';
        }
        break;
      case 'search':
        if (line.trim() === '===') {
          state = 'replace';
        } else {
          searchLines.push(line);
        }
        break;
      case 'replace':
        if (line.trim() === '>>>REPLACE') {
          state = 'done';
        } else {
          replaceLines.push(line);
        }
        break;
    }
    if (state === 'done') break;
  }

  if (state === 'done' || (state === 'replace' && replaceLines.length >= 0)) {
    // Accept if we at least got into the replace section (streaming may not have >>>REPLACE yet)
    if (searchLines.length > 0 || replaceLines.length > 0) {
      return {
        searchText: searchLines.join('\n'),
        replaceText: replaceLines.join('\n'),
        isDelta: true,
      };
    }
  }

  return { searchText: '', replaceText: '', isDelta: false };
}

export function parseEditBlocks(text: string): EditBlock[] {
  const blocks: EditBlock[] = [];
  const lines = text.split('\n');
  let offset = 0;
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (OPEN_FENCE.test(line)) {
      const startOffset = offset;
      const contentLines: string[] = [];
      i++;
      offset += line.length + 1;

      let closed = false;
      while (i < lines.length) {
        const inner = lines[i];
        if (CLOSE_FENCE.test(inner)) {
          closed = true;
          offset += inner.length + 1;
          i++;
          break;
        }
        contentLines.push(inner);
        offset += inner.length + 1;
        i++;
      }

      const content = contentLines.join('\n');
      const delta = parseDeltaContent(content);

      blocks.push({
        id: `edit-${startOffset}`,
        content,
        searchText: delta.searchText,
        replaceText: delta.replaceText,
        startOffset,
        endOffset: offset,
        isComplete: closed,
        isDelta: delta.isDelta,
      });
    } else {
      offset += line.length + 1;
      i++;
    }
  }

  return blocks;
}
