export const LATEST_RUNNER_VERSION = '0.2.0'

const DEFAULT_SITE = 'https://legan.app'

export type InstallCommands = { unix: string }

export function installCommands(siteOrigin: string, code: string): InstallCommands {
  const server = siteOrigin === DEFAULT_SITE ? '' : `LEGAN_SERVER=${siteOrigin} `
  return { unix: `curl -fsSL ${siteOrigin}/install.sh | ${server}LEGAN_CODE=${code} bash` }
}

const parts = (version: string): number[] | null => {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version)
  return match ? match.slice(1).map(Number) : null
}

export function isBehind(version: string | null, latest: string = LATEST_RUNNER_VERSION): boolean {
  const have = version ? parts(version) : null
  const want = parts(latest)
  if (!want) return false
  if (!have) return true
  for (let i = 0; i < 3; i++) if (have[i] !== want[i]) return (have[i] ?? 0) < (want[i] ?? 0)
  return false
}
