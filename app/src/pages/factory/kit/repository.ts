const GITHUB = 'github.com/'

export const repositoryName = (key: string): string => key.startsWith(GITHUB) ? key.slice(GITHUB.length) : key
