export const noticeKey = (inboundId: string, also: 'private' | 'late' | 'refused' | null = null): string => `channels:notice:${inboundId}${also ? `:${also}` : ''}`

export const tellKey = (inboundId: string, what: 'failed' | 'limit' | 'answers_notice'): string => `channels:tell:${inboundId}:${what}`

export const waitingKey = (runId: string): string => `channels:waiting:${runId}`

export const goneKey = (runId: string): string => `channels:gone:${runId}`

export const replyKey = (runId: string, also: string | null = null): string => `channels:reply:${runId}${also ? `:${also}` : ''}`
