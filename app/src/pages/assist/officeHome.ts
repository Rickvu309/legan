export function officeHome(query: Record<string, string | undefined>): boolean {
  if (query['home'] === 'office') return true
  if (query['home'] === 'work') return false
  return typeof window === 'undefined' || !('__STORYBOOK_ADDONS_CHANNEL__' in window)
}
