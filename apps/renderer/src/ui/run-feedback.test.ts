import { expect, it } from 'vitest';
import { runStatus, runtimeLabel } from './run-feedback';

it('distinguishes a rejected start, a stop and a timeout from an idle or successful run', () => {
  const exit = { code: 0, durationMs: 42, killedBy: null };
  expect(runStatus('idle', false, null)).toEqual({ status: 'idle', label: 'ready' });
  expect(runStatus('idle', true, null)).toEqual({ status: 'error', label: 'Run failed' });
  expect(runStatus('idle', false, exit)).toEqual({ status: 'ready', label: 'exit 0 · 42ms' });
  expect(runStatus('idle', false, { ...exit, killedBy: 'user' })).toEqual({ status: 'warning', label: 'Stopped · 42ms' });
  expect(runStatus('idle', false, { ...exit, killedBy: 'timeout' })).toEqual({ status: 'error', label: 'Timed out · 42ms' });
  expect(runStatus('idle', false, { ...exit, code: 1 }).status).toBe('error');
  expect(runStatus('running', false, null).status).toBe('running');
});

it('identifies the version reported by the embedded lane as V8', () => {
  expect(runtimeLabel('node', '24.18.0')).toBe('Node.js v24.18.0');
  expect(runtimeLabel('browser', null)).toBe('Chromium');
  expect(runtimeLabel('browser', '14.2')).toBe('Chromium · V8 14.2');
});
