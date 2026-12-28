import { create } from 'zustand';
import type {
  PerformanceCase,
  PerformanceCatalogResponse,
  PerformanceEvent,
  PerformanceMeasurement,
  PerformanceRunResult,
  PerformanceStartRequest,
  PerformanceTargetRef,
  PerformanceTargetOption,
  PerformanceTargetSelection
} from '@rh/protocol';
import { MAX_PERFORMANCE_TARGETS, PerformanceTargetSelectionSchema, performanceTargetMatches } from '@rh/protocol';
import { getActiveFile, useUi } from './ui';
import { updatePerformanceSource } from './performance-sources';

type PerformanceProgressPhase = 'resolving' | 'preparing' | 'warmup' | 'measurement';

interface PerformanceConfig {
  cases: PerformanceCase[];
  runTargets: PerformanceTargetSelection[];
  selectedProfiles: Record<string, string[]>;
  measurement: PerformanceMeasurement;
  results: PerformanceRunResult[];
}

interface PerformanceState extends PerformanceConfig {
  /** Immutable input for the displayed results, independent of the next run. */
  measured: PerformanceStartRequest | null;
  errorLabels: Record<string, string>;
  catalog: PerformanceCatalogResponse | null;
  loadingCatalog: boolean;
  catalogUpdatedAt: number;
  running: boolean;
  cancelling: boolean;
  outcome: 'completed' | 'partial' | 'cancelled' | 'failed' | null;
  startedAt: number | null;
  finishedAt: number | null;
  requestId: string | null;
  progress: string;
  progressCompleted: number;
  progressTotal: number;
  progressPhase: PerformanceProgressPhase | null;
  activeGroupId: string | null;
  completedGroups: number;
  totalGroups: number;
  errors: Record<string, string>;
  refreshCatalog: (force?: boolean) => Promise<void>;
  bindEvents: () => (() => void) | undefined;
  addCase: (item: PerformanceCase) => void;
  replaceSource: (id: string, source: PerformanceCase | 'snapshot') => void;
  duplicateCase: (id: string) => void;
  removeCase: (id: string) => void;
  renameCase: (id: string, label: string) => void;
  updateCaseBody: (id: string, body: string) => void;
  setCaseMode: (id: string, mode: PerformanceCase['mode']) => void;
  setCaseTarget: (id: string, target: PerformanceTargetOption | undefined) => void;
  toggleCaseProfile: (id: string, profileId: string) => void;
  setRunTargets: (targets: PerformanceTargetSelection[]) => void;
  toggleTarget: (target: PerformanceTargetOption) => void;
  toggleProfile: (target: PerformanceTargetOption, profileId: string) => void;
  setMeasurement: (patch: Partial<PerformanceMeasurement>) => void;
  applyPreset: (preset: 'quick' | 'reliable' | 'cold' | 'steady') => void;
  clearExperiment: () => void;
  clearResults: () => void;
  run: (casesOverride?: PerformanceCase[]) => Promise<void>;
  cancel: () => Promise<void>;
  handleEvent: (event: PerformanceEvent) => void;
}

const DEFAULT_MEASUREMENT: PerformanceMeasurement = { samples: 20, warmupRounds: 5, iterationsPerSample: 1_000, timeoutMs: 120_000, gcMode: 'runtime' };
const RUN_TARGETS_KEY = 'rh.performance.run-targets.v1';
const PERFORMANCE_CATALOG_TIMEOUT_MS = 35_000;
const PERFORMANCE_CATALOG_CACHE_MS = 30_000;
let catalogRequestToken = 0;

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error(message));
    }, timeoutMs);
    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

function loadRunTargets(): PerformanceTargetSelection[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(RUN_TARGETS_KEY) ?? 'null');
    if (!Array.isArray(raw)) return [];
    return raw.flatMap((item) => {
      const parsed = PerformanceTargetSelectionSchema.safeParse(item);
      return parsed.success ? [parsed.data] : [];
    });
  } catch { return []; }
}

function persistRunTargets(targets: readonly PerformanceTargetSelection[]): void {
  if (typeof localStorage === 'undefined') return;
  try { localStorage.setItem(RUN_TARGETS_KEY, JSON.stringify(targets)); } catch { /* optional storage */ }
}

export function performanceTargetKey(target: PerformanceTargetOption | PerformanceTargetOption['ref']): string {
  const ref = 'ref' in target ? target.ref : target;
  return `${ref.source}:${ref.id}:${ref.version ?? 'auto'}:${ref.provenance ?? 'auto'}`;
}

function sameTargets(left: PerformanceTargetSelection[], right: PerformanceTargetSelection[]): boolean {
  return left.length === right.length && left.every(({ target, profiles }, index) => {
    const other = right[index];
    return other && performanceTargetKey(target) === performanceTargetKey(other.target)
      && profiles.length === other.profiles.length && profiles.every((profile, i) => profile.id === other.profiles[i]?.id);
  });
}

export function measurementChanged({ measured, cases, runTargets, measurement }: Pick<PerformanceState, 'measured' | 'cases' | 'runTargets' | 'measurement'>): boolean {
  if (!measured) return false;
  return cases.length !== measured.cases.length || cases.some(({ id, body, mode }, index) => {
    const sample = measured.cases[index];
    return !sample || id !== sample.id || body !== sample.body || mode !== sample.mode;
  }) || !sameTargets(runTargets, measured.targets)
    || (Object.keys(measurement) as (keyof PerformanceMeasurement)[]).some((key) => measurement[key] !== measured.measurement[key]);
}

function requestId(): string {
  return typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `perf-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function naturalProfile(target: PerformanceTargetOption): string | undefined {
  return target.profiles.find((profile) => profile.id === 'natural' && profile.available)?.id
    ?? target.profiles.find((profile) => profile.available)?.id;
}

const initialExperiment: PerformanceConfig = { cases: [], runTargets: loadRunTargets(), selectedProfiles: {}, measurement: DEFAULT_MEASUREMENT, results: [] };
const emptyRun = {
  results: [] as PerformanceRunResult[], errors: {} as Record<string, string>,
  measured: null, errorLabels: {} as Record<string, string>,
  outcome: null, cancelling: false, startedAt: null, finishedAt: null,
  progress: 'ready', progressCompleted: 0, progressTotal: 0,
  progressPhase: null, activeGroupId: null, completedGroups: 0, totalGroups: 0
};
function afterEdit(state: PerformanceState) {
  if (state.results.length > 0 || state.running) return {};
  return { ...emptyRun, errors: state.errors.catalog ? { catalog: state.errors.catalog } : {} };
}

export const usePerformance = create<PerformanceState>((set, get) => ({
  ...initialExperiment,
  measured: null,
  errorLabels: {},
  catalog: null,
  loadingCatalog: false,
  catalogUpdatedAt: 0,
  running: false,
  cancelling: false,
  outcome: null,
  startedAt: null,
  finishedAt: null,
  requestId: null,
  progress: 'ready',
  progressCompleted: 0,
  progressTotal: 0,
  progressPhase: null,
  activeGroupId: null,
  completedGroups: 0,
  totalGroups: 0,
  errors: {},

  refreshCatalog: async (force = false) => {
    const state = get();
    // React StrictMode and reopening a tool must not restart expensive probes.
    if (state.loadingCatalog || state.running) return;
    if (!force && state.catalog && Date.now() - state.catalogUpdatedAt < PERFORMANCE_CATALOG_CACHE_MS) return;
    if (!window.api?.performanceCatalog) {
      set((current) => ({ errors: { ...current.errors, catalog: 'Performance is unavailable. Restart the app and try again.' } }));
      return;
    }
    const token = ++catalogRequestToken;
    set((state) => {
      const errors = { ...state.errors };
      delete errors.catalog;
      return { loadingCatalog: true, errors };
    });
    try {
      const catalog = await withTimeout(window.api.performanceCatalog(), PERFORMANCE_CATALOG_TIMEOUT_MS, 'runtime probing timed out; check installed runtime executables and retry');
      if (token !== catalogRequestToken) return;
      let selectedProfiles = { ...get().selectedProfiles };
      const valid = new Map(catalog.targets.map((target) => [performanceTargetKey(target), target]));
      selectedProfiles = Object.fromEntries(Object.entries(selectedProfiles).flatMap(([key, ids]) => {
        const target = valid.get(key);
        if (target === undefined || !target.available) return [];
        const supported = new Set(target.profiles.filter((profile) => profile.available).map((profile) => profile.id));
        const kept = ids.filter((id) => supported.has(id));
        return kept.length ? [[key, kept]] : [];
      }));
      if (Object.keys(selectedProfiles).length === 0) {
        const first = catalog.targets.find((target) => target.available);
        const natural = first?.profiles.find((profile) => profile.available);
        if (first && natural) selectedProfiles[performanceTargetKey(first)] = [natural.id];
      }
      const available = catalog.targets.filter((target) => target.available);
      const resolveTarget = (ref: PerformanceTargetRef): PerformanceTargetOption | undefined => available.find((target) => performanceTargetMatches(ref, target.ref));
      const configured = get().runTargets.flatMap((selection) => {
        const target = resolveTarget(selection.target);
        if (!target) return [];
        const profiles = selection.profiles.filter((profile) => target.profiles.some((candidate) => candidate.available && candidate.id === profile.id)).map((profile) => ({ id: profile.id, label: target.profiles.find((candidate) => candidate.id === profile.id)?.label ?? profile.label ?? profile.id }));
        return profiles.length ? [{ target: target.ref, profiles }] : [];
      });
      const fromLegacy = Object.entries(selectedProfiles).flatMap(([key, ids]) => {
        const target = available.find((candidate) => performanceTargetKey(candidate) === key);
        if (!target) return [];
        const profiles = ids.filter((id) => target.profiles.some((profile) => profile.available && profile.id === id)).map((id) => ({ id, label: target.profiles.find((profile) => profile.id === id)?.label ?? id }));
        return profiles.length ? [{ target: target.ref, profiles }] : [];
      });
      const fallback = configured.length ? configured : fromLegacy.length ? fromLegacy : (() => {
        const target = catalog.targets.find((candidate) => candidate.available);
        const profile = target?.profiles.find((candidate) => candidate.available);
        return target && profile ? [{ target: target.ref, profiles: [{ id: profile.id, label: profile.label }] }] : [];
      })();
      persistRunTargets(fallback);
      set({ catalog, loadingCatalog: false, catalogUpdatedAt: Date.now(), selectedProfiles, runTargets: fallback });
    } catch (error) {
      if (token !== catalogRequestToken) return;
      set((current) => ({ loadingCatalog: false, errors: { ...current.errors, catalog: error instanceof Error ? error.message : String(error) } }));
    }
  },

  bindEvents: () => {
    const offEvents = window.api?.onPerformanceEvent((event) => get().handleEvent(event));
    const offFiles = useUi.subscribe((next, previous) => {
      if (next.files === previous.files || !get().cases.length) return;
      for (const before of previous.files) {
        const after = next.files.find((file) => file.id === before.id);
        if (after === before) continue;
        const state = get();
        const cases = state.cases.map((item) => updatePerformanceSource(item, before, after));
        if (cases.some((item, index) => item !== state.cases[index])) set({ cases, ...afterEdit(state) });
      }
    });
    return () => { offEvents?.(); offFiles(); };
  },

  addCase: (item) => {
    if (get().running) return;
    set((state) => ({ cases: [...state.cases, { ...item, target: undefined, profileIds: undefined }], ...afterEdit(state) }));
  },
  replaceSource: (id, source) => {
    if (get().running) return;
    set((state) => ({
      cases: state.cases.map((item) => {
        if (item.id !== id) return item;
        if (source !== 'snapshot') return { ...source, id, label: item.label };
        if (!item.sourceSnapshot) return item;
        return { ...item, sourceRef: undefined, sourceMode: undefined, body: item.sourceSnapshot };
      }),
      ...afterEdit(state)
    }));
  },
  duplicateCase: (id) => {
    if (get().running) return;
    const source = get().cases.find((item) => item.id === id);
    if (!source) return;
    const copy = { ...source, id: requestId(), label: `${source.label} copy`.slice(0, 80) };
    set((state) => ({ cases: [...state.cases, copy], ...afterEdit(state) }));
  },
  removeCase: (id) => { if (!get().running) set((state) => ({ cases: state.cases.filter((item) => item.id !== id), ...afterEdit(state) })); },
  renameCase: (id, label) => { if (!get().running && label.trim()) set((state) => ({ cases: state.cases.map((item) => item.id === id ? { ...item, label: label.slice(0, 80) } : item) })); },
  updateCaseBody: (id, body) => { if (!get().running) set((state) => ({ cases: state.cases.map((item) => item.id === id ? { ...item, body } : item), ...afterEdit(state) })); },
  setCaseMode: (id, mode) => { if (!get().running) set((state) => ({ cases: state.cases.map((item) => item.id === id ? { ...item, mode } : item), ...afterEdit(state) })); },
  setCaseTarget: (id, target) => {
    if (get().running) return;
    set((state) => ({
      cases: state.cases.map((item) => {
        if (item.id !== id) return item;
        if (target === undefined) return { ...item, target: undefined, profileIds: undefined };
        const natural = naturalProfile(target);
        return { ...item, target: target.ref, profileIds: natural ? [natural] : undefined };
      }),
      ...afterEdit(state)
    }));
  },
  toggleCaseProfile: (id, profileId) => {
    if (get().running) return;
    const item = get().cases.find((candidate) => candidate.id === id);
    if (!item?.target) return;
    const target = get().catalog?.targets.find((candidate) => performanceTargetMatches(item.target, candidate.ref));
    const profile = target?.profiles.find((candidate) => candidate.id === profileId && candidate.available);
    if (!target || !profile) return;
    const current = item.profileIds ?? [naturalProfile(target) ?? profileId];
    const next = current.includes(profileId) ? current.filter((idValue) => idValue !== profileId) : [...current, profileId];
    set((state) => ({ cases: state.cases.map((candidate) => candidate.id === id ? { ...candidate, profileIds: next.length ? next : [profileId] } : candidate), ...afterEdit(state) }));
  },
  setRunTargets: (runTargets) => {
    if (get().running) return;
    const normalized = runTargets.filter((selection) => selection.profiles.length > 0).slice(0, MAX_PERFORMANCE_TARGETS).map((selection) => ({ target: selection.target, profiles: selection.profiles.slice(0, 8) }));
    if (sameTargets(normalized, get().runTargets)) return;
    persistRunTargets(normalized);
    set({ runTargets: normalized, ...afterEdit(get()) });
  },
  toggleTarget: (target) => {
    if (get().running || !target.available) return;
    const key = performanceTargetKey(target);
    const current = get().runTargets;
    const next = current.some((selection) => performanceTargetKey(selection.target) === key)
      ? current.filter((selection) => performanceTargetKey(selection.target) !== key)
      : (() => { const natural = target.profiles.find((profile) => profile.available); return natural ? [...current, { target: target.ref, profiles: [{ id: natural.id, label: natural.label }] }] : current; })();
    get().setRunTargets(next);
  },
  toggleProfile: (target, profileId) => {
    if (get().running) return;
    const profile = target.profiles.find((item) => item.id === profileId);
    if (!profile?.available) return;
    const key = performanceTargetKey(target);
    const currentSelection = get().runTargets.find((selection) => performanceTargetKey(selection.target) === key);
    const current = currentSelection?.profiles.map((item) => item.id) ?? [];
    const next = current.includes(profileId) ? current.filter((id) => id !== profileId) : [...current, profileId];
    const runTargets = get().runTargets.filter((selection) => performanceTargetKey(selection.target) !== key);
    if (next.length) runTargets.push({ target: target.ref, profiles: next.map((id) => ({ id, label: target.profiles.find((item) => item.id === id)?.label ?? id })) });
    get().setRunTargets(runTargets);
  },
  setMeasurement: (patch) => { if (!get().running) set((state) => ({ measurement: { ...state.measurement, ...patch }, ...afterEdit(state) })); },
  applyPreset: (preset) => {
    if (get().running) return;
    const gcMode = get().measurement.gcMode;
    const measurement: Record<typeof preset, PerformanceMeasurement> = {
      quick: { samples: 5, warmupRounds: 2, iterationsPerSample: 250, timeoutMs: 30_000, gcMode },
      reliable: { samples: 30, warmupRounds: 10, iterationsPerSample: 1_000, timeoutMs: 180_000, gcMode },
      cold: { samples: 15, warmupRounds: 0, iterationsPerSample: 1, timeoutMs: 120_000, gcMode },
      steady: { samples: 30, warmupRounds: 50, iterationsPerSample: 2_000, timeoutMs: 240_000, gcMode }
    };
    set({ measurement: measurement[preset], ...afterEdit(get()) });
  },
  clearExperiment: () => {
    if (get().running) return;
    persistRunTargets([]);
    set({ cases: [], runTargets: [], selectedProfiles: {}, measurement: DEFAULT_MEASUREMENT, ...emptyRun });
  },
  clearResults: () => { if (!get().running) set(emptyRun); },

  run: async (casesOverride) => {
    const state = get();
    if (state.running || state.loadingCatalog) return;
    // Runtime/profile selection is now a run-level matrix. Strip legacy
    // per-case assignments so every selected runtime executes every file case.
    const cases = (casesOverride ?? state.cases).map((item) => ({ ...item, target: undefined, profileIds: undefined }));
    const rejectRun = (message: string): void => {
      set({ ...emptyRun, outcome: 'failed', finishedAt: Date.now(), progress: 'failed', errors: { experiment: message } });
    };
    if (cases.length === 0) { rejectRun('Add at least one benchmark case.'); return; }
    if (cases.some((item) => !item.body.trim())) { rejectRun('Every case must contain executable code.'); return; }
    const targets: PerformanceTargetSelection[] = state.runTargets;
    if (targets.length === 0) { rejectRun('Select one available runtime and profile for your cases.'); return; }
    const id = requestId();
    const totalGroups = targets.reduce((sum, target) => sum + target.profiles.length, 0);
    const measured: PerformanceStartRequest = {
      requestId: id, workspaceId: getActiveFile()?.workspaceId ?? 'default', name: 'Performance experiment', setup: '', cases, targets,
      measurement: state.measurement, isolation: { mode: 'target-profile' }
    };
    set({ ...emptyRun, running: true, requestId: id, startedAt: Date.now(), measured, progress: 'Checking runtime capabilities…', progressPhase: 'resolving', totalGroups });
    try {
      const response = await window.api.performanceStart(measured);
      if (get().requestId === id) set({ totalGroups: response.totalGroups });
    } catch (error) {
      if (get().requestId !== id) return;
      set({ running: false, cancelling: false, outcome: 'failed', finishedAt: Date.now(), requestId: null, progress: 'failed', progressPhase: null, activeGroupId: null, errors: { experiment: error instanceof Error ? error.message : String(error) } });
    }
  },
  cancel: async () => {
    const { requestId: id, cancelling } = get();
    if (!id || cancelling) return;
    set({ cancelling: true });
    try {
      const response = await window.api.performanceCancel(id);
      if (!response.ok && get().requestId === id) throw new Error('The runtime did not acknowledge cancellation');
      // The correlated done event, not the IPC acknowledgement, ends the run.
    } catch (error) {
      if (get().requestId !== id) return;
      set((state) => ({ cancelling: false, errors: { ...state.errors, cancellation: `Could not stop: ${error instanceof Error ? error.message : String(error)}. Try again.` } }));
    }
  },

  handleEvent: (event) => {
    if (event.requestId !== get().requestId) return;
    if (event.type === 'progress') {
      if (event.completed < get().progressCompleted) return;
      set({ progress: event.message, progressCompleted: Math.min(event.completed, event.total), progressTotal: event.total, progressPhase: event.phase, activeGroupId: event.groupId ?? null });
    }
    else if (event.type === 'result') set((state) => {
      const results = [...state.results.filter((item) => item.groupId !== event.result.groupId), event.result];
      return { results, completedGroups: results.length };
    });
    else if (event.type === 'cell-error') set((state) => ({
      errors: { ...state.errors, [event.groupId]: event.message },
      errorLabels: { ...state.errorLabels, [event.groupId]: `${event.target.id} · ${event.profile.label ?? event.profile.id}` }
    }));
    else {
      const finished = event.status === 'completed' || event.status === 'partial';
      set((state) => ({ running: false, cancelling: false, outcome: event.status, finishedAt: Date.now(), requestId: null, progress: event.status, progressCompleted: finished ? Math.max(state.progressCompleted, state.progressTotal) : state.progressCompleted, progressPhase: null, activeGroupId: null, completedGroups: event.completedGroups, totalGroups: event.totalGroups }));
    }
  }
}));
