import type { RuntimeId } from '@rh/protocol';
import type { RunPhase } from '../state/run';
import { catalogName } from '../panels/runtimes/runtime-catalog';

type Exit = { code: number | null; durationMs: number; killedBy: string | null };

export function runStatus(phase: RunPhase, failedToStart: boolean, exit: Exit | null) {
  if (phase !== 'idle') return { status: 'running', label: phase } as const;
  if (failedToStart) return { status: 'error', label: 'Run failed' } as const;
  if (!exit) return { status: 'idle', label: 'ready' } as const;
  if (exit.killedBy === 'user') return { status: 'warning', label: `Stopped · ${exit.durationMs}ms` } as const;
  if (exit.killedBy === 'timeout') return { status: 'error', label: `Timed out · ${exit.durationMs}ms` } as const;
  return { status: exit.code === 0 ? 'ready' : 'error', label: `exit ${exit.code ?? '—'} · ${exit.durationMs}ms` } as const;
}

export function runtimeLabel(id: RuntimeId, version: string | null): string {
  const name = catalogName(id);
  if (!version) return name;
  // The embedded lane reports the V8 version, not the Chromium product version.
  return id === 'browser' ? `${name} · V8 ${version}` : `${name} v${version}`;
}
