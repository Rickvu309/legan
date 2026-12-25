export function atLeast(version: string | null, least: readonly number[]): boolean {
  const have = /^(\d+)\.(\d+)\.(\d+)/.exec(version ?? '')?.slice(1).map(Number)
  if (!have) return false
  const at = least.findIndex((part, i) => part !== have[i])
  return at < 0 || (have[at] ?? 0) > (least[at] ?? 0)
}
