/**
 * Process-wide unhandled-rejection counter. The handler stays
 * log-and-continue for single transients, but a systematically faulting
 * void-promise tick (watcher poll, reconciler) must become visible:
 * /system/metrics surfaces the count and alerts past a threshold.
 */
let count = 0;

export function incrementUnhandledRejections(): number {
  count += 1;
  return count;
}

export function getUnhandledRejectionCount(): number {
  return count;
}
