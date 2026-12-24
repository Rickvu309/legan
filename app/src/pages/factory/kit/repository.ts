const GITHUB = 'github.com/'

export const repositoryName = (key: string): string => key.startsWith(GITHUB) ? key.slice(GITHUB.length) : key

export const CLEAN_COPY = 'A build starts from a clean copy, so npm ci installs the packages first.'
