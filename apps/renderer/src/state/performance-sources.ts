import type { PerformanceCase } from '@rh/protocol';
import type { OpenFile } from './ui';

type Source = Pick<OpenFile, 'id' | 'relPath' | 'content'>;
type Range = NonNullable<PerformanceCase['sourceRef']>;

function offset(text: string, line: number, column: number): number {
  let start = 0;
  for (let n = 1; n < line; n++) {
    start = text.indexOf('\n', start) + 1;
    if (start === 0) return -1;
  }
  const end = text.indexOf('\n', start);
  const index = start + column - 1;
  return index <= (end < 0 ? text.length : end) ? index : -1;
}

function position(text: string, index: number): { line: number; column: number } {
  let start = 0;
  let line = 1;
  while (true) {
    const next = text.indexOf('\n', start);
    if (next < 0 || next >= index) break;
    start = next + 1;
    line++;
  }
  return { line, column: index - start + 1 };
}

/** Project a selection through one editor update. A replacement spanning a
 * boundary cannot safely be attributed to this sample. */
function moveSelection(ref: Range, before: string, after: string, body: string): [number, number] | null {
  const start = offset(before, ref.startLine, ref.startCol);
  const end = offset(before, ref.endLine, ref.endCol);
  if (start < 0 || end <= start || !body || before.slice(start, end).trim() !== body) return null;

  // An insertion immediately before the sample can share its prefix (e.g.
  // inserting a second "const ..." line). Check the full suffix first.
  const delta = after.length - before.length;
  if (delta !== 0 && start + delta >= 0 && before.slice(start) === after.slice(start + delta)) {
    if (before.slice(0, end) === after.slice(0, end)) return null; // Ambiguous duplicate.
    return [start + delta, end + delta];
  }
  let left = 0;
  while (left < before.length && before[left] === after[left]) left++;
  if (left >= end) return [start, end];
  let right = before.length;
  while (right > left && right + delta > left && before[right - 1] === after[right + delta - 1]) right--;
  if (right <= start) return [start + delta, end + delta];
  if (left < start || right > end || (left === start && right === end)) return null;
  return [start, end + delta];
}

/** Empty body means that the sample cannot run. Keep the last known code for
 * an explicit "Use snapshot" action, never as an implicit execution fallback. */
export function updatePerformanceSource(item: PerformanceCase, before: Source, after?: Source): PerformanceCase {
  const ref = item.sourceRef;
  if (!ref || (ref.fileId ? ref.fileId !== before.id : ref.relPath !== before.relPath)) return item;
  if (after && before.content === after.content && before.relPath === after.relPath) return item;
  const lost = (): PerformanceCase => ({ ...item, body: '', sourceSnapshot: item.body || item.sourceSnapshot });
  if (!after) return lost();
  const range = item.sourceMode === 'selection'
    ? moveSelection(ref, before.content, after.content, item.body)
    : [0, after.content.length] as const;
  if (!range) return lost();
  const [start, end] = range;
  const body = after.content.slice(start, end).trim();
  if (!body) return lost();
  const from = position(after.content, start);
  const to = position(after.content, end);
  return {
    ...item, body, sourceSnapshot: body, sourceLabel: after.relPath,
    sourceRef: {
      fileId: after.id, relPath: after.relPath, startLine: from.line, startCol: from.column, endLine: to.line, endCol: to.column
    }
  };
}
