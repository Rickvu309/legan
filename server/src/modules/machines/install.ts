import type { AgentId, Computer } from '../../../../shared/index.ts'

export const LATEST_RUNNER_VERSION = '0.2.278'
export const SHARED_FROM = '0.2.273'

export const TRIES_CHECKS_FROM = '0.2.86'

export const FOLLOWS_FROM = '0.2.255'
export const RESOLVES_CONFLICTS_FROM = '0.2.271'
export const CARRIES_ONTO_FROM = '0.2.260'
export const FEEDBACK_FROM = '0.2.268'

export const CHECKS_BUILDS_FROM = '0.2.111'

export const LENDS_CODEX_FROM = '0.2.135'
export const LENDS_FROM: Readonly<Record<AgentId, string | null>> = { claude: null, codex: LENDS_CODEX_FROM, grok: null }

export const TESTS_FROM = '0.2.148'

export const PULL_OPTIONS_FROM = '0.2.263'

export const ISSUES_FROM = '0.2.272'
export const COMPARES_FROM = '0.2.174'

const DEFAULT_SITE = 'https://legan.app'
export const MARKS_FROM = '0.2.41'
export const HUB_JOBS_FROM = '0.2.82'
export const HUB_GUESTS_FROM = '0.2.178'
export const HUB_ENDS_GUESTS_FROM = '0.2.198'
export const HUB_CODEX_FROM = '0.2.232'
export const HUB_AGENT_FROM: Readonly<Record<AgentId, string | null>> = { claude: null, codex: HUB_CODEX_FROM, grok: null }
export const HUB_ACCOUNT_FROM = '0.2.239'
export const SAYS_UNSURE_FROM = '0.2.167'
export const CODEX_ADDRESS_FROM = '0.2.199'
export const ADDRESS_FROM: Readonly<Record<AgentId, string | null>> = { claude: null, codex: CODEX_ADDRESS_FROM, grok: null }
export const SOURCES_FROM = '0.2.59'
export const CONNECT_FROM = '0.2.181'
export const CODE_FROM = '0.2.216'
export const UNFINISHED_CODE_FROM = '0.2.227'
export const HUB_REQUESTS_FROM = '0.2.231'
export const TAILSCALE_SIGN_IN_FROM = '0.2.236'
export const STAYS_ON_CHANGES_FROM = '0.2.238'
export const HUB_MOVES_FROM = '0.2.242'

export type InstallCommands = { unix: string; windows: string }

export function installCommands(siteOrigin: string, code: string): InstallCommands {
  const own = siteOrigin === DEFAULT_SITE
  return {
    unix: `curl -fsSL ${siteOrigin}/install.sh | ${own ? '' : `LEGAN_SERVER=${siteOrigin} `}LEGAN_CODE=${code} bash`,
    windows: `${own ? '' : `$env:LEGAN_SERVER='${siteOrigin}'; `}$env:LEGAN_CODE='${code}'; irm ${siteOrigin}/install.ps1 | iex`,
  }
}

export function updateCommand(siteOrigin: string, os: string): string {
  const own = siteOrigin === DEFAULT_SITE
  if (/^windows\b/i.test(os)) return `${own ? '' : `$env:LEGAN_SERVER='${siteOrigin}'; `}irm ${siteOrigin}/install.ps1 | iex`
  return `curl -fsSL ${siteOrigin}/install.sh | ${own ? '' : `LEGAN_SERVER=${siteOrigin} `}bash`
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

type NotTaken = NonNullable<Computer['notTaken']>

export const stillNotTaken = (version: string | null, notTaken: NotTaken | null | undefined): NotTaken | null => (notTaken && isBehind(version) && !isBehind(notTaken.version) ? notTaken : null)

export const waitsForCommand = (version: string | null, notTaken: NotTaken | null | undefined): boolean => stillNotTaken(version, notTaken)?.why === 'needs_command'
