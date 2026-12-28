import { afterEach, expect, it, vi } from 'vitest';
import type { RuntimeId } from '@rh/protocol';
import { consoleRows } from './console-rows';

afterEach(() => vi.unstubAllGlobals());

async function setup() {
  vi.stubGlobal('localStorage', { getItem: () => null });
  const { useRun } = await import('../../state/run');
  const runId = 'test-run';
  useRun.setState({ ...useRun.getInitialState(), phase: 'running', runId });
  const emit = useRun.getState().handleEvent;
  const log = (line: number, text: string) => emit({ type: 'console', runId, line, text, level: 'log' });
  const stdout = (data: string) => emit({ type: 'stdout', runId, data });
  const output = (runtime: RuntimeId = 'node') => {
    const { lines, consoleEntries } = useRun.getState();
    return consoleRows(lines, consoleEntries, runtime).map((row) =>
      'entry' in row ? row.entry.text : 'result' in row ? row.result.value.prim : row.text);
  };
  return { useRun, runId, emit, log, stdout, output };
}

it('keeps calls in arrival order, including repeated calls, with one row per Node echo', async () => {
  const { log, stdout, output, useRun } = await setup();
  stdout('L2: A\n');
  log(2, 'A');
  log(1, 'B');
  log(1, 'B');
  stdout('L1: B\nL1: B\n');
  expect(output()).toEqual(['A', 'B', 'B']);
  expect(useRun.getState().inlineByLine[1]).toHaveLength(2);
});

it('matches only Node echoes, even when stdout is split around stderr or includes multiline logs', async () => {
  const { runId, emit, log, stdout, output } = await setup();
  log(1, 'A\nB');
  stdout('rawL1: ');
  emit({ type: 'stderr', runId, data: 'L1: A\n' });
  stdout('A\nB\nL1: different\nL1: A\nB\n');
  expect(output()).toEqual(['A\nB', 'raw', 'L1: A', 'L1: different', 'L1: A', 'B']);
  expect(output('deno')).toEqual(['A\nB', 'rawL1: A', 'L1: A', 'B', 'L1: different', 'L1: A', 'B']);
});

it('mixes results and raw output in sequence, updates promise slots, and clears only Console', async () => {
  const { runId, useRun, emit, log, stdout, output } = await setup();
  stdout('before\n');
  emit({ type: 'result', runId, index: 0, line: 3, value: { t: 'promise' } });
  log(2, 'middle');
  emit({ type: 'result', runId, index: 1, line: 3, value: { t: 'number', prim: '2' } });
  emit({ type: 'result', runId, index: 2, line: 4, value: { t: 'undefined' } });
  emit({ type: 'stderr', runId, data: 'after\n' });
  emit({ type: 'result', runId, index: 0, value: { t: 'number', prim: '1' } });
  emit({ type: 'console', runId: 'stale', line: 1, text: 'wrong', level: 'log' });
  expect(output()).toEqual(['before', '1', 'middle', '2', 'after']);
  useRun.getState().clearConsole();
  expect(output()).toEqual([]);
  expect(useRun.getState().reports).toHaveLength(3);
  expect(useRun.getState().resultByLine[3]?.children).toHaveLength(2);
  log(5, 'later');
  expect(output()).toEqual(['later']);
});
