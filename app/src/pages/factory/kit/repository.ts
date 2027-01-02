const GITHUB = 'github.com/'

export const onGitHub = (key: string): boolean => key.startsWith(GITHUB)

export const repositoryName = (key: string): string => onGitHub(key) ? key.slice(GITHUB.length) : key
