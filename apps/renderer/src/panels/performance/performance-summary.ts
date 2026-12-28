import type { PerformanceRunResult } from '@rh/protocol';

/** Comparisons are paired within a group, always against its first sample.
 * A ranking of medians across runtimes cannot establish a winner. */
export function performanceSummary(results: readonly PerformanceRunResult[], caseCount: number) {
  const pairs = results.flatMap((group) => group.comparisons);
  const expected = results.length * (caseCount - 1);
  const clear = pairs.filter((pair) => pair.significance === 'candidate-faster' || pair.significance === 'baseline-faster');
  const warnings = results.flatMap((group) => group.results.flatMap((item) => item.warnings));
  const warning = warnings.find((item) => item.code === 'high-variance') ?? warnings[0];
  let title = 'Measurement complete';
  if (caseCount === 1 && results.length > 1) title = 'Medians only · no paired comparison';
  if (expected > 0) {
    if (pairs.length !== expected || pairs.some((pair) => pair.significance === 'insufficient-data')) {
      title = 'Not enough data for a full comparison';
    } else if (clear.length === 0) {
      title = 'No clear winner';
    } else if (expected === 1) {
      title = clear[0]?.significance === 'candidate-faster' ? 'B is faster than A' : 'A is faster than B';
    } else {
      title = `${clear.length} of ${expected} comparisons show a clear difference`;
    }
  }
  return { title, warning: warning?.message };
}
