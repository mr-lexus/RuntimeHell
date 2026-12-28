import { afterEach, expect, it, vi } from 'vitest';
import { valueForLine } from './line-results';

afterEach(() => vi.unstubAllGlobals());

it('preserves a single object and its prototype tree without wrapping it', () => {
  const value = { t: 'object' as const, children: [{ k: '[[Prototype]]', node: { t: 'null' as const } }] };
  expect(valueForLine([{ index: 0, line: 1, value }], 1)).toBe(value);
  expect(valueForLine([], 2)).toBeUndefined();
});

it('retains same-line captures, undefined, promise settlements and run correlation', async () => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
  const { useRun } = await import('./run');
  useRun.setState({ phase: 'running', runId: 'current', reports: [], resultByLine: {} });
  const emit = (index: number, value: { t: 'object' | 'promise' | 'undefined' | 'number'; prim?: string }, line?: number, runId = 'current') => useRun.getState().handleEvent({ type: 'result', runId, index, value, line });
  emit(0, { t: 'object' }, 1);
  emit(1, { t: 'promise' }, 1);
  emit(2, { t: 'undefined' }, 2);
  emit(1, { t: 'number', prim: '42' });
  emit(0, { t: 'number', prim: '999' }, 1, 'stale');
  expect(useRun.getState().resultByLine[1]?.children?.map((child) => child.node)).toEqual([{ t: 'object' }, { t: 'number', prim: '42' }]);
  expect(useRun.getState().resultByLine[2]).toEqual({ t: 'undefined' });
  expect(useRun.getState().reports).toHaveLength(3);
});

it('compares the captured source through edits, saves, tab changes and the next run', async () => {
  vi.stubGlobal('localStorage', { getItem: () => null });
  vi.stubGlobal('window', { api: {
    startRun: async () => ({ ok: true, runId: 'source-test', runtimeVersion: 'test' }),
    saveFile: async () => ({ ok: true })
  } });
  const { useRun, runSourceStatus } = await import('./run');
  const { useUi, getActiveFile } = await import('./ui');
  useRun.setState(useRun.getInitialState());
  useUi.setState(useUi.getInitialState());
  const ui = useUi.getState();
  const file = { id: 'a', relPath: 'a.js', content: '1 + 2', dirty: false, language: 'javascript' };
  const status = () => runSourceStatus(useRun.getState(), getActiveFile());
  ui.openFile(file);
  expect(status()).toBe('other');
  const starting = useRun.getState().requestStart();
  ui.updateContent('a', '\n1 + 2');
  expect(status()).toBe('stale');
  await starting;
  const result = { type: 'result', runId: 'source-test', index: 0, value: { t: 'number', prim: '3' } } as const;
  useRun.getState().handleEvent({ ...result, line: 1 });
  useRun.getState().handleEvent({ type: 'exit', runId: result.runId, code: 0, signal: null, durationMs: 1, killedBy: null });
  await ui.saveFile('a');
  expect(getActiveFile()?.dirty).toBe(false);
  expect(status()).toBe('stale');
  ui.openFile({ ...file, id: 'b', relPath: 'b.js' });
  expect(status()).toBe('other');
  ui.setActive('a');
  expect(useRun.getState().consoleEntries).toHaveLength(1);
  ui.updateContent('a', file.content);
  expect(status()).toBe('current');
  ui.updateContent('a', '\n1 + 2');
  await ui.saveFile('a');
  await useRun.getState().requestStart();
  expect(status()).toBe('current');
  expect(useRun.getState().consoleEntries).toEqual([]);
  useRun.getState().handleEvent({ ...result, line: 2 });
  expect(useRun.getState().resultByLine).toEqual({ 2: result.value });
});
