export const channelPath = (kind: string): string => `/bot/${kind}`

export const movedChannel = (raw: string, hash: string): string => raw.replace(/^\/settings\/connections\//, '/bot/') + (hash.startsWith('#/') ? '' : hash)
