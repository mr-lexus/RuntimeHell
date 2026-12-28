import type { RuntimeId } from '@rh/protocol';
import type { ConsoleEventRow, ConsoleLine } from '../../state/run';

/**
 * Node writes each structured console frame to stdout again as L{line}: {text}.
 * The streams may arrive in either order. Match one complete echo per call,
 * including embedded newlines, without hiding unrelated user output.
 */
function withoutNodeEchoes(lines: readonly ConsoleLine[], entries: readonly ConsoleEventRow[]): ConsoleLine[] {
  const echoes = new Map<string, string[][]>();
  for (const row of entries) {
    if (!('entry' in row)) continue;
    const parts = `L${row.entry.line}: ${row.entry.text}`.split('\n').map((part) => part.replace(/\r$/, ''));
    const first = parts[0]!;
    const matches = echoes.get(first) ?? [];
    matches.push(parts);
    echoes.set(first, matches);
  }

  const stdout = lines.filter((line) => line.stream === 'stdout');
  const raw = lines.filter((line) => line.stream === 'stderr');
  for (let i = 0; i < stdout.length; i++) {
    const line = stdout[i]!;
    // A previous process.stdout.write() may have left an unterminated prefix.
    const offset = line.text.search(/L\d+: /);
    const matches = offset < 0 ? undefined : echoes.get(line.text.slice(offset));
    const index = matches?.findIndex((parts) => parts.every((part, j) => {
      const current = stdout[i + j];
      return current && !current.partial && current.text.slice(j === 0 ? offset : 0) === part;
    }));
    if (!matches || index === undefined || index < 0) {
      raw.push(line);
      continue;
    }
    if (offset > 0) raw.push({ ...line, text: line.text.slice(0, offset) });
    i += matches.splice(index, 1)[0]!.length - 1;
  }
  return raw;
}

export function consoleRows(
  lines: readonly ConsoleLine[],
  entries: readonly ConsoleEventRow[],
  runtime: RuntimeId | null
): (ConsoleLine | ConsoleEventRow)[] {
  const raw = runtime === 'node' ? withoutNodeEchoes(lines, entries) : lines;
  const visible = entries.filter((row) => 'entry' in row || row.result.value.t !== 'undefined');
  return [...raw, ...visible].sort((a, b) => a.seq - b.seq);
}
