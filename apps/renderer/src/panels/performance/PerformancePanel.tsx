import { useEffect, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { PerformanceCase, PerformanceCaseResult, PerformanceRunResult, PerformanceStartRequest } from '@rh/protocol';
import type { SelectionInfo } from '../../editor/selection-service';
import { Button, EmptyState, InstrumentFrame } from '../../ui/primitives';
import { PerformanceStatus } from './PerformanceStatus';
import { PerformanceControls } from './PerformanceControls';
import { measurementChanged, usePerformance } from '../../state/performance';

interface ActiveFileLike { id?: string; relPath: string; content: string; language: string }
interface PerformancePanelProps { activeFile: ActiveFileLike | null; selection: SelectionInfo | null }

function formatNs(value: number): string {
  if (!Number.isFinite(value)) return '—';
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)} ms`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(2)} µs`;
  return `${value.toFixed(2)} ns`;
}

function caseLetter(index: number): string {
  let value = index + 1;
  let label = '';
  while (value > 0) {
    value -= 1;
    label = String.fromCharCode(65 + (value % 26)) + label;
    value = Math.floor(value / 26);
  }
  return label;
}

function makeCase(activeFile: ActiveFileLike, selection: SelectionInfo | null, index: number): PerformanceCase | null {
  const body = (selection?.text ?? activeFile.content).trim();
  if (!body) return null;
  const id = typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `case-${Date.now()}-${index}`;
  const lines = activeFile.content.split(/\r?\n/);
  const lastLine = Math.max(1, lines.length);
  const fileRange = { ...(activeFile.id ? { fileId: activeFile.id } : {}), relPath: activeFile.relPath, startLine: 1, startCol: 1, endLine: lastLine, endCol: (lines[lastLine - 1]?.length ?? 0) + 1 };
  return {
    id, label: `Case ${caseLetter(index)}`, sourceLabel: activeFile.relPath, body, mode: /\bawait\b/.test(body) ? 'async' : 'sync', sourceSnapshot: body,
    sourceMode: selection ? 'selection' : 'file', sourceRef: selection ? { ...(activeFile.id ? { fileId: activeFile.id } : {}), relPath: activeFile.relPath, startLine: selection.startLine, startCol: selection.startCol, endLine: selection.endLine, endCol: selection.endCol } : fileRange
  };
}

function exportJson(results: readonly PerformanceRunResult[], measured: PerformanceStartRequest): void {
  const payload = JSON.stringify({ exportedAt: new Date().toISOString(), ...measured, results }, null, 2);
  const url = URL.createObjectURL(new Blob([payload], { type: 'application/json' }));
  const anchor = document.createElement('a');
  anchor.href = url; anchor.download = `runtimehell-performance-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  anchor.click(); URL.revokeObjectURL(url);
}

function groupLabel(group: PerformanceRunResult): string {
  return `${group.environment.runtimeId} ${group.environment.runtimeVersion} / ${group.profile.label ?? group.profile.id}`;
}

function caseResult(group: PerformanceRunResult, caseId: string): PerformanceCaseResult | undefined {
  return group.results.find((item) => item.caseId === caseId);
}

function percentDelta(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  return `${value > 0 ? '+' : ''}${value.toFixed(1)}%`;
}


function PerformanceChart({ results, cases }: { results: readonly PerformanceRunResult[]; cases: readonly PerformanceCase[] }): React.JSX.Element | null {
  const max = Math.max(...results.flatMap((group) => group.results.map((item) => item.metrics.medianNsPerOp)), 0);
  return <section className="rh-perf-chart" aria-label="Median benchmark chart">
    <div className="rh-perf-chart-head"><strong>Median time per operation</strong><span>{cases.length > 1 ? 'A is the baseline in each group' : 'Shorter bars indicate lower medians'}</span></div>
    {results.map((group) => <div className="rh-perf-chart-rows" key={group.groupId}>
      <strong>{groupLabel(group)}</strong>
      {cases.map((item, index) => {
        const value = caseResult(group, item.id)?.metrics.medianNsPerOp;
        if (value === undefined) return null;
        return <div className="rh-perf-chart-row" key={item.id}>
          <span className="rh-perf-chart-label" title={item.label}>{caseLetter(index)} · {item.label}</span>
          <div className="rh-perf-chart-track"><div className="rh-perf-chart-grow"><span className={`is-case-${index % 2}`} style={{ transform: `scaleX(${max > 0 ? value / max : 0})` }} /></div></div>
          <strong>{formatNs(value)}</strong>
        </div>;
      })}
    </div>)}
  </section>;
}

export function PerformancePanel({ activeFile, selection, active = true }: PerformancePanelProps & { active?: boolean }): React.JSX.Element {
  // Progress samples should update only the small status readout, not every
  // code card and result cell. These slices change at user/group boundaries.
  const state = usePerformance(useShallow(({
    cases, runTargets, measurement, measured, results, running, outcome, finishedAt, catalog, loadingCatalog, errors, errorLabels,
    addCase, replaceSource, renameCase, setCaseMode, duplicateCase, removeCase, clearResults, refreshCatalog
  }) => ({
    cases, runTargets, measurement, measured, results, running, outcome, finishedAt, catalog, loadingCatalog, errors, errorLabels,
    addCase, replaceSource, renameCase, setCaseMode, duplicateCase, removeCase, clearResults, refreshCatalog
  })));
  const scroll = useRef<HTMLDivElement>(null);
  const [baselineGroupId, setBaselineGroupId] = useState<string>('');
  const [compactView, setCompactView] = useState<'cases' | 'results'>('cases');
  useEffect(() => { if (active) void usePerformance.getState().refreshCatalog(); }, [active]);
  useEffect(() => { if (state.running || state.outcome) setCompactView('results'); }, [state.running, state.outcome, state.finishedAt]);
  useEffect(() => { if (scroll.current) scroll.current.scrollTop = 0; }, [compactView, state.running, state.finishedAt]);
  useEffect(() => {
    if (!state.results.some((item) => item.groupId === baselineGroupId)) setBaselineGroupId(state.results[0]?.groupId ?? '');
  }, [baselineGroupId, state.results]);

  const sourceText = (selection?.text ?? activeFile?.content ?? '').trim();
  const canCapture = activeFile !== null && Boolean(sourceText) && !state.running;
  const runCount = state.runTargets.reduce((count, item) => count + item.profiles.length, 0);
  const blocked = state.cases.some((item) => !item.body && (item.sourceMode === 'selection' || state.results.length > 0));
  const measured = state.measured;
  const stale = state.results.length > 0 && measurementChanged(state);
  const resultCases = !stale ? state.cases : measured?.cases ?? state.cases;
  const baselineGroup = state.results.find((item) => item.groupId === baselineGroupId) ?? state.results[0];
  const baselineCase = resultCases[0];

  const addCase = (): void => {
    if (!activeFile) return;
    const item = makeCase(activeFile, selection, state.cases.length);
    if (item) state.addCase(item);
  };

  return <div className={`rh-perf is-${compactView}`}>
    <div className="rh-perf-scroll" ref={scroll} tabIndex={0} role="region" aria-label={compactView === 'cases' ? 'Performance code samples' : 'Performance results'}>
    <div className="rh-perf-toolbar">
    <div className="rh-perf-view-switch" role="group" aria-label="Performance sections">
      <button type="button" aria-pressed={compactView === 'cases'} className={compactView === 'cases' ? 'is-active' : ''} onClick={() => setCompactView('cases')}>
        Code samples <span>{state.cases.length}</span>
      </button>
      <button type="button" aria-pressed={compactView === 'results'} className={compactView === 'results' ? 'is-active' : ''} onClick={() => setCompactView('results')}>
        Results <span>{state.running ? 'running' : state.results.length}</span>
      </button>
    </div>
    <PerformanceControls blocked={blocked} />
    </div>
    {blocked && compactView === 'results' && <div className="rh-perf-notice" role="alert">A sample has no source. <Button onClick={() => setCompactView('cases')}>Fix code samples</Button></div>}
    {stale && <div className="rh-perf-notice" role="status">Code or settings changed. Results and JSON show the previous run.</div>}
    <PerformanceStatus active={active} />
    {compactView === 'results' && Object.entries(state.errors).map(([key, message]) => {
      const label = state.errorLabels[key];
      return <div className="rh-perf-error" role="alert" key={key}>
        <strong>{label ?? key}</strong><span>{message}</span>
        {label && <details><summary>Run ID</summary><code>{key}</code></details>}
      </div>;
    })}
    <InstrumentFrame className="rh-perf-cases-frame" index="PERF" title="CASES" showHeader={false} state={state.running ? 'focused' : 'active'}>
      <div className="rh-perf-builder">
        <section className="rh-perf-section">
         <div className="rh-perf-section-title"><span>{state.cases.length} {state.cases.length === 1 ? 'sample' : 'samples'} × {runCount} {runCount === 1 ? 'run' : 'runs'}</span><span className="rh-perf-section-actions"><Button onClick={addCase} disabled={!canCapture}>{selection ? 'Add selection' : 'Add file'}</Button></span></div>
          {state.cases.length === 0 && <EmptyState title="Compare code, not guesses" detail="1. Add a file or selection. 2. Choose runtimes. 3. Run comparison. Linked samples use your latest edits." />}
          {state.cases.length > 0 && <p className="rh-perf-guidance">Linked samples use the latest editor content when you run. Every runtime/profile measures every sample.</p>}
          <div className="rh-perf-cases">
            {state.cases.map((item, index) => {
              const invalid = !item.body.trim();
              const preview = (item.body || item.sourceSnapshot || '').slice(0, 240).split(/\r?\n/).slice(0, 3).join('\n');
              return <article className={`rh-perf-case ${item.body.trim() ? '' : 'is-invalid'}`} key={item.id}>
              <div className="rh-perf-case-head">
                <span className="rh-perf-case-index">{caseLetter(index)}</span>
                <input aria-label={`Case ${index + 1} label`} value={item.label} disabled={state.running} onChange={(event) => state.renameCase(item.id, event.target.value)} />
                <select aria-label={`${item.label} execution mode`} value={item.mode} disabled={state.running} onChange={(event) => state.setCaseMode(item.id, event.target.value as PerformanceCase['mode'])}>
                  <option value="sync">sync</option><option value="async">async / await</option>
                </select>
                <Button className="rh-perf-icon-button" aria-label={`Clone ${item.label}`} title="Clone case" onClick={() => state.duplicateCase(item.id)} disabled={state.running}>⧉</Button>
                <Button className="rh-perf-icon-button" aria-label={`Remove ${item.label}`} title="Remove case" onClick={() => state.removeCase(item.id)} disabled={state.running}>×</Button>
              </div>
              <div className="rh-perf-case-reference" title={item.sourceLabel}>
                <span>{invalid ? 'Link unavailable' : item.sourceRef ? `${item.sourceMode} · live` : 'Snapshot'}</span>
                <code>{item.sourceLabel}</code>
                {!invalid && item.sourceMode === 'selection' && item.sourceRef && <small>L{item.sourceRef.startLine}:{item.sourceRef.startCol}–L{item.sourceRef.endLine}:{item.sourceRef.endCol}</small>}
              </div>
              {invalid && <div className="rh-perf-case-warning" role="alert">
                <span>Select code again in the editor or use the saved copy below.</span>
                <Button disabled={!canCapture || !selection} onClick={() => {
                  const replacement = activeFile && selection && makeCase(activeFile, selection, index);
                  if (replacement) state.replaceSource(item.id, replacement);
                }}>Link selection</Button>
                {item.sourceSnapshot && <Button disabled={state.running} onClick={() => state.replaceSource(item.id, 'snapshot')}>Use snapshot</Button>}
              </div>}
              <pre className="rh-perf-preview">{preview}{preview.length < (item.body || item.sourceSnapshot || '').length && '…'}</pre>
            </article>;
            })}
          </div>
        </section>

        {!state.loadingCatalog && state.errors.catalog && <div className="rh-loading-state is-error" role="alert"><span>{state.errors.catalog}</span><Button onClick={() => { void state.refreshCatalog(true); }}>Retry discovery</Button></div>}
        {!state.loadingCatalog && !state.errors.catalog && !state.catalog?.targets.some((target) => target.available) && <EmptyState title="No benchmark targets" detail="Install a runtime in the Runtimes tool." />}
      </div>
    </InstrumentFrame>

    <InstrumentFrame className="rh-perf-results-frame" index="RUN" title="COMPARISON" state={Object.keys(state.errors).length ? 'error' : state.running ? 'focused' : 'idle'} actions={<>
      {state.results.length > 0 && measured && <Button onClick={() => exportJson(state.results, measured)} disabled={state.running}>export JSON</Button>}
      {(state.outcome || state.results.length > 0 || Object.keys(state.errors).length > 0) && <Button onClick={state.clearResults} disabled={state.running}>clear results</Button>}
    </>}>
      {state.results.length === 0 && Object.keys(state.errors).length === 0 && <div className="rh-perf-muted">{state.running ? 'Results appear as each runtime/profile finishes. You can stop at any time and keep completed measurements.' : 'No measurements yet. Add code samples, choose runtimes and run a comparison.'}</div>}
      {state.results.length > 0 && <div className="rh-perf-results-scroll">
        <PerformanceChart results={state.results} cases={resultCases} />
        <div className="rh-perf-compare-controls">
          <strong>COMPARE</strong>
           <span>{resultCases.length > 1 ? `${resultCases.length} samples · paired changes vs A · ${baselineCase?.label}` : 'same code across runtimes / profiles'}</span>
          {resultCases.length === 1 && <label>baseline runtime<select value={baselineGroup?.groupId ?? ''} onChange={(event) => setBaselineGroupId(event.target.value)}>{state.results.map((group) => <option value={group.groupId} key={group.groupId}>{groupLabel(group)}</option>)}</select></label>}
          <span>Negative delta is faster; positive delta is slower.</span>
        </div>
        <div className="rh-perf-matrix-wrap"><table className="rh-perf-matrix" style={{ minWidth: (resultCases.length + 1) * 164 }}>
           <thead><tr><th>runtime / profile</th>{resultCases.map((item, index) => <th key={item.id}>{caseLetter(index)} · {item.label}<small>{index > 0 ? 'delta vs A' : 'median time / operation'}</small></th>)}</tr></thead>
          <tbody>{state.results.map((group) => <tr key={group.groupId} className={resultCases.length === 1 && group.groupId === baselineGroup?.groupId ? 'is-baseline-row' : ''}>
            <th><strong>{group.environment.runtimeId} {group.environment.runtimeVersion}</strong><span>{group.profile.label ?? group.profile.id}</span><small>{group.environment.engineId} {group.environment.engineVersion ?? '—'} · GC {group.environment.gcMode}</small></th>
            {resultCases.map((item, index) => {
              const result = caseResult(group, item.id);
              const baseline = resultCases.length > 1 ? caseResult(group, baselineCase?.id ?? '') : caseResult(baselineGroup ?? group, item.id);
              const isBaseline = resultCases.length > 1 ? index === 0 : group.groupId === baselineGroup?.groupId;
              const paired = group.comparisons.find((candidate) => candidate.candidateCaseId === item.id);
              const delta = paired?.percentChange ?? (result && baseline && baseline.metrics.medianNsPerOp > 0 && !isBaseline ? ((result.metrics.medianNsPerOp / baseline.metrics.medianNsPerOp) - 1) * 100 : null);
              return <td key={item.id} className={isBaseline ? 'is-baseline' : paired?.significance === 'candidate-faster' ? 'is-faster' : paired?.significance === 'baseline-faster' ? 'is-slower' : ''}>
                {result ? <><strong>{formatNs(result.metrics.medianNsPerOp)}</strong><span>{result.metrics.throughput.toFixed(0)} ops/s</span>{isBaseline ? <small>baseline</small> : delta !== null && <small>{percentDelta(delta)}{paired ? ` · ${paired.significance.replaceAll('-', ' ')}` : ' · median ratio'}</small>}{result.warnings.map((warning) => <small className="is-warning" title={warning.code} key={warning.code}>⚠ {warning.message}</small>)}</> : '—'}
              </td>;
            })}
          </tr>)}</tbody>
        </table></div>
        {state.results.map((group) => <details className="rh-perf-details" key={`${group.groupId}:details`}><summary>{groupLabel(group)} · diagnostics</summary><div><code>{group.environment.executable} {group.environment.flags.join(' ')}</code><span>GC policy: {group.environment.gcMode}</span>{group.results.map((item) => <span key={item.caseId}>{item.label}: mean {formatNs(item.metrics.meanNsPerOp)}, p95 {formatNs(item.metrics.p95NsPerOp)}, p99 {formatNs(item.metrics.p99NsPerOp)}, σ {formatNs(item.metrics.stddevNsPerOp)}, {item.metrics.sampleCount} samples</span>)}</div></details>)}
      </div>}
    </InstrumentFrame>
    </div>
  </div>;
}
