export const returnPlace = (redirectUri: string): string => {
  const { protocol, host } = new URL(redirectUri)
  return `${protocol}//${host}`
}

export const shownAs = ({ agent, redirectUri }: { agent: string; redirectUri: string | null }): { isNamed: boolean; returnsTo: string | null } =>
  redirectUri === null ? { isNamed: true, returnsTo: null } : { isNamed: agent !== new URL(redirectUri).host, returnsTo: returnPlace(redirectUri) }
