export const noticeKey = (inboundId: string): string => `channels:notice:${inboundId}`

export const tellKey = (inboundId: string, what: 'failed' | 'limit'): string => `channels:tell:${inboundId}:${what}`

export const waitingKey = (runId: string): string => `channels:waiting:${runId}`

export const replyKey = (runId: string, also: string | null = null): string => `channels:reply:${runId}${also ? `:${also}` : ''}`
