import { afterEach, expect, it, vi } from 'vitest';
import type { BinaryProgressEvent } from '@rh/protocol';
import { runtimeMissing, useRuntimes } from './runtimes';

afterEach(() => {
  useRuntimes.setState(useRuntimes.getInitialState());
  vi.unstubAllGlobals();
});

it('distinguishes an unchecked runtime, a missing runtime, nvm and embedded Chromium', async () => {
  const listBinaries = vi.fn(async () => ({
    systemRuntimes: { node: null, bun: null, deno: null }, installed: [],
    nvm: { versions: [{ version: '22.0.0', active: true }] }
  }));
  vi.stubGlobal('window', { api: { listBinaries } });
  const { getState } = useRuntimes;
  expect(runtimeMissing(getState(), 'bun')).toBe(false);
  await getState().checkLocal();
  await getState().checkLocal();
  expect(listBinaries).toHaveBeenCalledExactlyOnceWith({ localOnly: true });
  expect(getState().loadedOnce).toBe(false);
  expect(runtimeMissing(getState(), 'bun')).toBe(true);
  expect(runtimeMissing(getState(), 'browser')).toBe(false);
  expect(runtimeMissing(getState(), 'node')).toBe(false);
  useRuntimes.setState({ selected: { node: 'system' } });
  expect(runtimeMissing(getState(), 'node')).toBe(true);
});

it('unlocks an unversioned engine install when the resolved download fails', async () => {
  let emit!: (event: BinaryProgressEvent) => void;
  const installEngine = vi.fn(async () => {
    emit({ kind: 'runtime', id: 'd8-debug', version: '1.2.3', receivedBytes: 100, totalBytes: 200 });
    return { ok: false, message: 'Incomplete download' };
  });
  vi.stubGlobal('window', { api: {
    onBinariesProgress: (callback: typeof emit) => { emit = callback; return () => {}; }, installEngine
  } });
  useRuntimes.getState().bindEvents();
  await useRuntimes.getState().install('engine', 'd8-debug');
  expect(useRuntimes.getState().progress).toEqual({});
  expect(useRuntimes.getState().notice).toContain('Incomplete download');
  await useRuntimes.getState().install('engine', 'd8-debug');
  expect(installEngine).toHaveBeenCalledTimes(2);
});
