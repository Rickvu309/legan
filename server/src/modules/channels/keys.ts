export const noticeKey = (inboundId: string, isPrivate = false): string => `channels:notice:${inboundId}${isPrivate ? ':private' : ''}`

export const tellKey = (inboundId: string, what: 'failed' | 'limit' | 'answers_notice'): string => `channels:tell:${inboundId}:${what}`

export const waitingKey = (runId: string): string => `channels:waiting:${runId}`

export const replyKey = (runId: string, also: string | null = null): string => `channels:reply:${runId}${also ? `:${also}` : ''}`
