import feature from './feature.json'

export const storeKey = 'feature:' + feature.key

export function data() {
  return { [storeKey]: 'open' }
}

export const fresh = data
