import { describe, expect, it } from 'vitest';
import type { PerformanceCase } from '@rh/protocol';
import { updatePerformanceSource } from './performance-sources';

const body = 'function sum() {\n  return 42;\n}';
const file = { id: 'tab', relPath: 'entry.ts', content: `const a = 1;\n${body}\nsum();` };
const sample: PerformanceCase = {
  id: 'b', label: 'Case B', mode: 'sync', body, sourceSnapshot: body, sourceMode: 'selection',
  sourceRef: { fileId: file.id, relPath: file.relPath, startLine: 2, startCol: 1, endLine: 4, endCol: 2 }
};

describe('linked benchmark selections', () => {
  it('moves the range with lines before the sample, then follows edits inside it', () => {
    const shifted = { ...file, content: '\n' + file.content };
    const moved = updatePerformanceSource(sample, file, shifted);
    expect(moved).toMatchObject({ body, sourceRef: { startLine: 3, endLine: 5 } });
    const edited = { ...shifted, content: shifted.content.replace('42', 'a +\n    10') };
    const changed = updatePerformanceSource(moved, shifted, edited);
    expect(changed).toMatchObject({ body: body.replace('42', 'a +\n    10'), sourceRef: { startLine: 3, endLine: 6 } });
    expect(updatePerformanceSource(changed, edited, shifted)).toEqual(moved);
    expect(updatePerformanceSource(moved, shifted, file)).toMatchObject(sample);
  });

  it('tracks columns and CRLF line breaks without consuming adjacent inserted text', () => {
    const original = { ...file, content: 'first\r\nabc xyz\r\n' };
    const part = { ...sample, body: 'xyz', sourceRef: { ...sample.sourceRef!, startCol: 5, endLine: 2, endCol: 8 } };
    const prefixed = { ...file, content: 'first\r\n\r\nabc 123 xyz\r\n' };
    const moved = updatePerformanceSource(part, original, prefixed);
    expect(moved).toMatchObject({ body: 'xyz', sourceRef: { startLine: 3, startCol: 9, endLine: 3, endCol: 12 } });
    expect(updatePerformanceSource(moved, prefixed, { ...prefixed, content: prefixed.content.replace('xyz', 'xyz!') })).toEqual(moved);
  });

  it('does not absorb a nearby declaration that shares the first words of the sample', () => {
    const earlier = { ...file, content: file.content.replace(body, 'function other() {}\n' + body) };
    expect(updatePerformanceSource(sample, file, earlier)).toMatchObject({ body, sourceRef: { startLine: 3, endLine: 5 } });
    const duplicate = { ...file, content: file.content.replace(body, body + '\n' + body) };
    expect(updatePerformanceSource(sample, file, duplicate).body).toBe('');
  });

  it('does not silently use old text after deleting a selection, crossing its boundary or closing the tab', () => {
    for (const content of [file.content.replace(body, ''), file.content.replace(body, '  '), file.content.slice(20), '']) {
      const after = { ...file, content };
      const lost = updatePerformanceSource(sample, file, after);
      expect(lost).toMatchObject({ body: '', sourceSnapshot: body });
      expect(updatePerformanceSource(lost, after, file).body).toBe('');
    }
    expect(updatePerformanceSource(sample, file)).toMatchObject({ body: '', sourceSnapshot: body });
  });

  it('follows renamed tabs by identity and ignores a different file with the old name', () => {
    const renamed = updatePerformanceSource(sample, file, { ...file, relPath: 'new.ts' });
    expect(renamed).toMatchObject({ body, sourceLabel: 'new.ts', sourceRef: { relPath: 'new.ts' } });
    expect(updatePerformanceSource(sample, { ...file, id: 'other' })).toBe(sample);
  });
});
