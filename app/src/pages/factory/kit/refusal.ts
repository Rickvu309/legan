import { ApiError } from '../../../lib/remote/index.ts'

const NO_ANSWER = 'No answer from Legan'
const NOT_SENT = 'Not sent. Try again later.'
const UNREACHED = 'Legan can’t be reached. Nothing changed. Try again when you’re online.'
const NOT_LOADED = 'Couldn’t load this.'

const ON_OUR_SIDE: Partial<Record<string, { says: string; next: string }>> = {
  internal: { says: 'Something went wrong on our side', next: 'Try again.' },
  database_busy: { says: 'Legan is taking too long to answer', next: 'Try again in a minute.' },
}

const onOurSide = (error: unknown) => error instanceof ApiError ? ON_OUR_SIDE[error.code] : undefined

export const unanswered = (error: unknown): string => onOurSide(error)?.says ?? 'Legan can’t be reached'

export class NotSent extends ApiError {
  constructor() {
    super({ code: 'network', message: '', status: 0 })
  }
}

export const isRefusal = (error: unknown): error is ApiError => error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 408 && !error.code.startsWith('http_')

export function refusalOf(error: unknown, look = ''): string {
  if (error instanceof ApiError && error.status === 503 && error.code === 'document_open_timeout' && !error.wordless) return error.message
  if (isRefusal(error)) return error.message
  if (error instanceof NotSent) return look ? UNREACHED : NOT_SENT
  const trouble = onOurSide(error)
  if (trouble) return `${trouble.says}. ${look || trouble.next}`
  return look ? `${NO_ANSWER}. ${look}` : NO_ANSWER
}

export const loadProblem = (error: unknown): string => isRefusal(error) && !error.wordless ? error.message : NOT_LOADED
