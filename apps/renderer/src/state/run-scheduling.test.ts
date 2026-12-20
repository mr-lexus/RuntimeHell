import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it('does not auto-run another tab or repeat a manual run after the debounce delay', async () => {
  vi.stubGlobal('localStorage', { getItem: () => null });
  const startRun = vi.fn(async () => ({ ok: true, runId: 'manual-run', runtimeVersion: 'test' }));
  vi.stubGlobal('window', { api: { startRun } });
  const { useUi } = await import('./ui');
  const { useRun, AUTORUN_DEBOUNCE_MS } = await import('./run');
  vi.useFakeTimers();
  const run = useRun.getState();
  const ui = useUi.getState();
  const file = { id: 'a', relPath: 'a.js', language: 'javascript', content: '1', dirty: false };
  try {
    run.setAutoRun(true);
    ui.openFile(file);
    run.scheduleAutoRun();
    ui.openFile({ ...file, id: 'b', relPath: 'b.js', content: '2' });
    await vi.advanceTimersByTimeAsync(AUTORUN_DEBOUNCE_MS);
    expect(startRun).not.toHaveBeenCalled();

    run.scheduleAutoRun();
    await run.requestStart();
    run.handleEvent({ type: 'exit', runId: 'manual-run', code: 0, signal: null, durationMs: 1, killedBy: null });
    await vi.advanceTimersByTimeAsync(AUTORUN_DEBOUNCE_MS);
    expect(startRun).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ relPath: 'b.js' }));
  } finally {
    run.setAutoRun(false);
    useRun.setState(useRun.getInitialState());
    useUi.setState(useUi.getInitialState());
  }
});

it('cancels an already queued auto-run without changing the user preference', async () => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
  const { useRun, AUTORUN_DEBOUNCE_MS } = await import('./run');
  const { useUi } = await import('./ui');
  useUi.getState().openFile({ id: 'a', relPath: 'a.js', language: 'javascript', content: '1', dirty: false });
  vi.useFakeTimers();
  const original = useRun.getState().requestStart;
  const requestStart = vi.fn().mockResolvedValue(undefined);
  useRun.setState({ autoRun: true, requestStart });
  try {
    useRun.getState().scheduleAutoRun();
    useRun.getState().cancelScheduledRun();
    await vi.advanceTimersByTimeAsync(AUTORUN_DEBOUNCE_MS + 1);
    expect(requestStart).not.toHaveBeenCalled();
    expect(useRun.getState().autoRun).toBe(true);
    useRun.getState().scheduleAutoRun();
    await vi.advanceTimersByTimeAsync(AUTORUN_DEBOUNCE_MS + 1);
    expect(requestStart).toHaveBeenCalledTimes(1);
  } finally {
    useRun.getState().setAutoRun(false);
    useRun.setState({ requestStart: original });
    useUi.setState(useUi.getInitialState());
  }
});
