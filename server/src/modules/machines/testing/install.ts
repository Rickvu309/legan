export { CHECKS_BUILDS_FROM, CODEX_ADDRESS_FROM, COMPARES_FROM, HUB_GUESTS_FROM, HUB_JOBS_FROM, LENDS_CODEX_FROM, SOURCES_FROM, TESTS_FROM } from '../install.ts'

export const oneBefore = (version: string): string => {
  const [major = 0, minor = 0, patch = 0] = version.split('.').map(Number)
  return patch > 0 ? `${major}.${minor}.${patch - 1}` : `${major}.${minor - 1}.999`
}
