/**
 * Run state (plan todo 11): binds renderer UI to the main-process
 * ExecutionManager over the typed preload bridge. Console lines are capped;
 * reports are last-wins per index (promise settlements overwrite
 * placeholders). Auto-run debounces at 800ms and never stacks runs — the
 * main process additionally enforces single-flight per workspace.
 */
import { create } from 'zustand';
import type { RunEvent, RunStartRejected, RunStartResponse, RuntimeId, SerializedValue } from '@rh/protocol';
import { detectSourceLanguage, type DetectedLanguage } from '../editor/language-detection';
import { getActiveFile, useUi, type OpenFile } from './ui.js';
import { useRuntimes } from './runtimes.js';
import { valueForLine, type CapturedReport } from './line-results';

export type RunPhase = 'idle' | 'running' | 'cancelling';

export interface ConsoleLine {
  readonly seq: number;
  readonly stream: 'stdout' | 'stderr';
  readonly text: string;
  readonly partial?: boolean;
}

const MAX_LINES = 2000;
export const AUTORUN_DEBOUNCE_MS = 800;

interface LastExit {
  code: number | null;
  durationMs: number;
  killedBy: string | null;
}

export interface InlineConsoleEntry {
  readonly line: number;
  readonly column?: number;
  readonly level: 'log' | 'error' | 'warn' | 'info' | 'debug' | 'table' | 'dir' | 'trace';
  readonly text: string;
  readonly args?: SerializedValue[];
}

/** Sequence numbers span both structured events and raw output chunks. */
export type ConsoleEventRow =
  | { seq: number; entry: InlineConsoleEntry }
  | { seq: number; result: CapturedReport };

/** Language mode for the run pipeline. Automatic derives a concrete language from the active source. */
export type RunLang = 'auto' | DetectedLanguage;
export type ResolvedRunLang = DetectedLanguage;

export function resolveRunLanguage(mode: RunLang, file: Pick<OpenFile, 'relPath' | 'content'> | null): ResolvedRunLang {
  if (mode !== 'auto') return mode;
  return file === null ? 'js' : detectSourceLanguage(file.content, file.relPath);
}

interface RunState {
  phase: RunPhase;
  runId: string | null;
  /** Source file that produced the current inline output/result maps. */
  runFileId: string | null;
  runPath: string | null;
  failedStage: RunStartRejected['stage'] | 'bridge' | null;
  requestedVersion: string | undefined;
  runSource: string | null;
  runtimeVersion: string | null;
  /** Runtime id that executed the last run (runtime switching). */
  lastRuntimeId: RuntimeId | null;
  timeoutMs: number;
  lines: ConsoleLine[];
  consoleEntries: ConsoleEventRow[];
  reports: CapturedReport[];
  inlineByLine: Record<number, InlineConsoleEntry[]>;
  resultByLine: Record<number, SerializedValue>;
  lastExit: LastExit | null;
  autoRun: boolean;
  notice: string | null;
  /** Events can arrive before the startRun IPC response (notably the fast
   * hidden Chromium lane). Hold them until the response gives us the runId. */
  pendingEvents: RunEvent[];
  lang: RunLang;
  setAutoRun: (v: boolean) => void;
  setTimeoutMs: (ms: number) => void;
  setLang: (lang: RunLang) => void;
  requestStart: () => Promise<void>;
  scheduleAutoRun: () => void;
  cancelScheduledRun: () => void;
  requestCancel: () => Promise<void>;
  handleEvent: (e: RunEvent) => void;
  clearConsole: () => void;
}

let seqCounter = 0;
let debounceTimer: ReturnType<typeof setTimeout> | null = null;

export function runSourceStatus(
  run: Pick<RunState, 'runFileId' | 'runSource'>,
  file: Pick<OpenFile, 'id' | 'content'> | null | undefined
): 'other' | 'current' | 'stale' {
  if (!file || file.id !== run.runFileId) return 'other';
  return file.content === run.runSource ? 'current' : 'stale';
}

export function useRunSourceStatus(fileId: string | null | undefined): ReturnType<typeof runSourceStatus> {
  const file = useUi((s) => s.files.find((item) => item.id === fileId));
  return useRun((s) => fileId === undefined ? 'current' : runSourceStatus(s, file));
}

function api(): Window['api'] | null {
  return typeof window !== 'undefined' && window.api ? window.api : null;
}

async function cancelActiveRun(runId: string): Promise<void> {
  let notice: string;
  try {
    if ((await api()?.cancelRun(runId))?.ok) return;
    notice = 'Could not cancel the run';
  } catch (error) {
    notice = error instanceof Error ? error.message : String(error);
  }
  if (useRun.getState().runId === runId) useRun.setState({ phase: 'running', notice });
}

function pushLine(lines: ConsoleLine[], stream: ConsoleLine['stream'], text: string): ConsoleLine[] {
  const next = [...lines, { seq: ++seqCounter, stream, text }];
  return next.length > MAX_LINES ? next.slice(next.length - MAX_LINES) : next;
}

function appendOutput(lines: ConsoleLine[], stream: ConsoleLine['stream'], chunk: string): ConsoleLine[] {
  if (!chunk) return lines;
  const next = [...lines];
  // A chunk from the other stream can arrive between two pieces of the same line.
  let previous = next.length - 1;
  while (previous >= 0 && next[previous]?.stream !== stream) previous--;
  const partial = next[previous]?.partial ? next[previous] : undefined;
  const parts = ((partial?.text ?? '') + chunk).split('\n');
  const tail = parts.pop()!;
  if (partial) {
    if (!parts.length) {
      next[previous] = { ...partial, text: tail };
      return next;
    }
    next[previous] = { seq: partial.seq, stream, text: parts.shift()!.replace(/\r$/, '') };
  }
  for (const text of parts) next.push({ seq: ++seqCounter, stream, text: text.replace(/\r$/, '') });
  if (tail) next.push({ seq: ++seqCounter, stream, text: tail, partial: true });
  return next.slice(-MAX_LINES);
}

function upsertReport(
  reports: RunState['reports'],
  index: number,
  value: SerializedValue,
  line?: number
): RunState['reports'] {
  const others = reports.filter((r) => r.index !== index);
  const sourceLine = line ?? reports.find((report) => report.index === index)?.line;
  return [...others, { index, value, line: sourceLine }].sort((a, b) => a.index - b.index);
}

export const useRun = create<RunState>((set, get) => ({
  phase: 'idle',
  runId: null,
  runFileId: null,
  runPath: null,
  failedStage: null,
  requestedVersion: undefined,
  runSource: null,
  runtimeVersion: null,
  lastRuntimeId: null,
  timeoutMs: 5000,
  lines: [],
  consoleEntries: [],
  reports: [],
  inlineByLine: {},
  resultByLine: {},
  lastExit: null,
  autoRun: false,
  notice: null,
  pendingEvents: [],
  lang: 'auto',

  setTimeoutMs: (ms) => set({ timeoutMs: ms }),

  setAutoRun: (v) => {
    if (!v) get().cancelScheduledRun();
    set({ autoRun: v });
  },

  setLang: (lang) => set({ lang }),

  requestStart: async () => {
    get().cancelScheduledRun();
    const bridge = api();
    if (!bridge) {
      set({ notice: 'runtime bridge unavailable' });
      return;
    }
    if (get().phase !== 'idle') {
      return;
    }
    const file: OpenFile | null = getActiveFile();
    if (!file) {
      set({ notice: 'no file open' });
      return;
    }
    const rt = useRuntimes.getState();
    set({
      phase: 'running', runId: null, runFileId: file.id, runPath: file.relPath, runSource: file.content,
      lastRuntimeId: rt.activeRuntime, requestedVersion: rt.selected[rt.activeRuntime], runtimeVersion: null, failedStage: null,
      lines: [], consoleEntries: [], reports: [], inlineByLine: {}, resultByLine: {},
      lastExit: null, notice: null, pendingEvents: []
    });
    const language = resolveRunLanguage(get().lang, file);
    let response: RunStartResponse;
    try {
      response = await bridge.startRun({
        workspaceId: file.workspaceId ?? 'default',
        relPath: file.relPath,
        content: file.content,
        timeoutMs: get().timeoutMs,
        runtimeId: rt.activeRuntime,
        runtimeVersion: rt.selected[rt.activeRuntime] ?? undefined,
        lang: language
      });
    } catch (error) {
      set({ phase: 'idle', pendingEvents: [], failedStage: 'bridge', notice: error instanceof Error ? error.message : String(error) });
      return;
    }
    if (!response.ok) {
      set({ phase: 'idle', pendingEvents: [], failedStage: response.stage });
      if (response.stage === 'transform' || response.stage === 'transpile') {
        let lines = get().lines;
        for (const err of response.errors ?? []) {
          lines = pushLine(lines, 'stderr', `${err.line ? `${err.line}:${err.column ?? 1} ` : ''}${err.text}`);
        }
        const first = response.errors?.[0];
        const position = first?.line ? ` at ${first.line}:${first.column ?? 1}` : '';
        set({ lines, notice: first ? `Build failed${position} — ${first.text}` : `${response.stage} failed` });
      } else if (response.stage === 'active') {
        set({ notice: 'a run is already active' });
      } else {
        set({ notice: response.message ?? 'failed to start run' });
      }
      return;
    }
    const stopRequested = get().phase === 'cancelling';
    const pendingEvents = get().pendingEvents.filter((event) => event.runId === response.runId);
    set({ runId: response.runId, runtimeVersion: response.runtimeVersion, pendingEvents: [] });
    // Replay in arrival order after correlation is established. This prevents
    // a short browser run from losing its console/result/exit events while the
    // renderer is still awaiting the startRun IPC response.
    for (const event of pendingEvents) get().handleEvent(event);
    if (stopRequested && get().runId === response.runId) {
      await cancelActiveRun(response.runId);
    }
  },

  scheduleAutoRun: () => {
    if (!get().autoRun) return;
    get().cancelScheduledRun();
    const file = getActiveFile();
    if (!file) return;
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      const current = getActiveFile();
      if (current?.id !== file.id || current.relPath !== file.relPath || current.content !== file.content) return;
      void get().requestStart();
    }, AUTORUN_DEBOUNCE_MS);
  },

  cancelScheduledRun: () => {
    if (debounceTimer !== null) clearTimeout(debounceTimer);
    debounceTimer = null;
  },

  requestCancel: async () => {
    const { runId, phase } = get();
    if (phase !== 'running') return;
    set({ phase: 'cancelling' });
    if (runId !== null) await cancelActiveRun(runId);
  },

  handleEvent: (e) => {
    const state = get();
    if (state.runId !== e.runId) {
      if (state.runId === null && state.phase !== 'idle') {
        const pending = state.pendingEvents.length >= 256
          ? [...state.pendingEvents.slice(-255), e]
          : [...state.pendingEvents, e];
        set({ pendingEvents: pending });
      }
      return;
    }
    switch (e.type) {
      case 'stdout':
      case 'stderr':
        set({ lines: appendOutput(state.lines, e.type, e.data) });
        break;
      case 'console': {
        const entry: InlineConsoleEntry = {
          line: e.line,
          column: e.column,
          level: e.level,
          text: e.text,
          args: e.args
        };
        const byLine = { ...state.inlineByLine };
        const existing = byLine[entry.line] ?? [];
        byLine[entry.line] = [...existing, entry];
        const consoleEntries = [...state.consoleEntries, { seq: ++seqCounter, entry }].slice(-MAX_LINES);
        set({ inlineByLine: byLine, consoleEntries });
        break;
      }
      case 'result': {
        const nextReports = upsertReport(state.reports, e.index, e.value, e.line);
        const nextByLine = { ...state.resultByLine };
        const result = nextReports.find((report) => report.index === e.index)!;
        const line = result.line;
        if (typeof line === 'number' && line > 0) {
          const value = valueForLine(nextReports, line);
          if (value) nextByLine[line] = value;
        }
        // A promise settles in its original slot, even if other calls have logged since.
        const index = state.consoleEntries.findIndex((row) => 'result' in row && row.result.index === e.index);
        const consoleEntries = index === -1
          ? [...state.consoleEntries, { seq: ++seqCounter, result }].slice(-MAX_LINES)
          : state.consoleEntries.map((row, i) => i === index ? { seq: row.seq, result } : row);
        set({ reports: nextReports, resultByLine: nextByLine, consoleEntries });
        break;
      }
      case 'exit':
        set({
          phase: 'idle',
          runId: null,
          lastExit: { code: e.code, durationMs: e.durationMs, killedBy: e.killedBy }
        });
        break;
      case 'error':
        // Keep the correlation id until the matching exit event arrives; the
        // runner emits both for process/browser failures and exit carries the
        // final duration/code for the status bar.
        set({ lines: pushLine(state.lines, 'stderr', `[runner error] ${e.message}`) });
        break;
    }
  },

  clearConsole: () => set({ lines: [], consoleEntries: [], notice: null })
}));
