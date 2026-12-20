export function selectRollbackTarget(releaseNames: string[], currentName: string | null): string | null;
export function computePrunableReleases(
  releaseNames: string[],
  currentName: string | null,
  keepCount?: number,
): string[];
