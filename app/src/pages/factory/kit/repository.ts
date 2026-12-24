import { leganCommand } from '../../../lib/agent/fixes.ts'

const GITHUB = 'github.com/'

export const onGitHub = (key: string): boolean => key.startsWith(GITHUB)

export const repositoryName = (key: string): string => onGitHub(key) ? key.slice(GITHUB.length) : key

export const addRepository = (os?: string): string => leganCommand('repo add . --online-check "npm ci" --check "npm test"', os)
export const CLEAN_COPY = 'A build starts from a clean copy, so npm ci installs the packages first.'
