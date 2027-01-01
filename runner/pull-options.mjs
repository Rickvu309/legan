export const validTarget = value => typeof value === 'string' && value.length <= 200 && /^[a-z0-9_][a-z0-9._/-]*$/i.test(value) && !value.endsWith('.') && value.split('/').every(part => part && !part.startsWith('.') && !part.endsWith('.lock') && !part.includes('..'))

const login = value => typeof value === 'string' && /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/i.test(value) && !value.includes('--')

export function validOptions(options) {
  if (!options || typeof options !== 'object' || !Object.keys(options).length || Object.keys(options).some(key => !['draft', 'target', 'reviewers'].includes(key))) return false
  const { draft, target, reviewers } = options
  return (draft === undefined || draft === true) && (target === undefined || validTarget(target)) &&
    (reviewers === undefined || (Array.isArray(reviewers) && reviewers.length > 0 && reviewers.length <= 10 && reviewers.every(login) && new Set(reviewers.map(name => name.toLowerCase())).size === reviewers.length))
}
