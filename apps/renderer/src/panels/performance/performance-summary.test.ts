import { describe, expect, it } from 'vitest';
import type { PerformanceComparison, PerformanceRunResult } from '@rh/protocol';
import { performanceSummary } from './performance-summary';

function group(significance?: PerformanceComparison['significance']): PerformanceRunResult {
  return {
    requestId: 'test-request', groupId: 'node:natural', target: { source: 'runtime', id: 'node' }, profile: { id: 'natural' },
    environment: { platform: 'test', arch: 'x64', cpu: 'test', logicalCores: 1, runtimeId: 'node', runtimeVersion: '24', executable: 'node', flags: [], gcMode: 'runtime' },
    results: ['a', 'b'].map((caseId) => ({
      caseId, label: caseId, samples: [],
      metrics: { meanNsPerOp: 2, minNsPerOp: 1, medianNsPerOp: caseId === 'a' ? 2 : 1.6, p75NsPerOp: 2, p95NsPerOp: 3, p99NsPerOp: 4, maxNsPerOp: 5, stddevNsPerOp: 1, throughput: 5e8, sampleCount: 5, totalIterations: 1250 },
      warnings: caseId === 'a' ? [{ code: 'no-observable-result', message: 'No explicit return value' }] : [{ code: 'high-variance', message: 'High variance' }]
    })),
    comparisons: significance ? [{ baselineCaseId: 'a', candidateCaseId: 'b', significance, medianRatio: .8, percentChange: -20, confidenceLow: .7, confidenceHigh: 1.1 }] : [],
    scheduleSeed: 1, rounds: 5
  };
}

describe('performance summary', () => {
  it('prioritizes uncertainty and variance even for visibly different medians', () => {
    expect(performanceSummary([group('indistinguishable')], 2)).toEqual({ title: 'No clear winner', warning: 'High variance' });
    expect(performanceSummary([group('insufficient-data')], 2).title).toContain('Not enough data');
    expect(performanceSummary([group()], 2).title).toContain('Not enough data');
  });

  it('only names a winner for a single conclusive pair', () => {
    expect(performanceSummary([group('candidate-faster')], 2).title).toBe('B is faster than A');
    expect(performanceSummary([group('baseline-faster')], 2).title).toBe('A is faster than B');
    expect(performanceSummary([group('candidate-faster'), group('indistinguishable')], 2).title).toContain('1 of 2 comparisons');
    expect(performanceSummary([group(), group()], 1).title).toContain('no paired comparison');
  });
});
