import type { AgentAccount, AiKind, Doc, DeviceSession, ProposedIssue, SlideEdit, SlideEditResult, SourceAnswer, SourcePick, WaitingAnswer, WaitingText } from '../../../../shared/index.ts'

type QuoteSource = { run?: string; document?: string }

type RunMessage = WithRequestId & { addedByHand?: readonly string[] | undefined }

type RunsAsk = {
  kind: AiKind
  sessionId?: string | null | undefined
  issueId?: string | null | undefined
  documentId?: string | null | undefined
  projectId?: string | null | undefined
  sources?: readonly string[] | undefined
  files?: readonly { fileId: string }[] | undefined
  quote?: QuoteSource | QuoteSource[] | undefined
  pick?: SourcePick | null | undefined
}

const UNREACHABLE = 'Legan can’t be reached right now. Check your connection, then try again.'

const WORDS: Partial<Record<number, string>> = {
  403: 'Legan didn’t allow this.',
  404: 'Legan couldn’t find this. It may be gone.',
  408: 'That didn’t work. Try again.',
  409: 'This changed in the meantime. Look at it again, then try once more.',
  413: 'This is too large to send. Make it smaller, then try again.',
  429: 'Too many tries right now. Wait a minute, then try again.',
}

const wordsFor = (status: number): string => WORDS[status] ?? (status >= 500 ? 'Something went wrong on our side. Try again.' : 'That didn’t work.')

export const cameWithoutWords = (code: unknown): boolean => typeof code === 'string' && (code.startsWith('http_') || code === 'invalid_request' || code === 'invalid_json')

export interface ApiErrorFields {
  code: string
  message?: string
  status: number
  wordless?: boolean
}

export class ApiError extends Error {
  code: string
  status: number
  wordless: boolean

  constructor({ code, message, status, wordless = !message || cameWithoutWords(code) }: ApiErrorFields) {
    super(message || code)
    this.name = 'ApiError'
    this.code = code
    this.status = status
    this.wordless = wordless
  }

  static editsKept({ id, title }: Pick<Doc, 'id' | 'title'>, n?: number) {
    const message = `Your edits to “${title?.trim() || 'Untitled'}” were kept as version ${n ?? 'a new version'}.`
    return Object.assign(new ApiError({ code: 'document_unsaved', status: 409, message }), { documentId: id })
  }

  get network(): boolean {
    return this.code === 'network'
  }

  get signedOut(): boolean {
    return this.status === 401
  }

  get forNow(): boolean {
    return refusedForNow(this)
  }
}

interface MaybeRefusal {
  code?: unknown
  status?: unknown
}

export const refusedForNow = (error: unknown): boolean => {
  if (!error || typeof error !== 'object') return false
  const { code, status } = error as MaybeRefusal
  return code === 'network' || code === 'origin_refused' || (typeof status === 'number' && (status >= 500 || status === 408 || status === 429))
}

const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz'
export const newRequestId = (prefix = 'req'): string => `${prefix}-${Date.now().toString(36)}-${Array.from(crypto.getRandomValues(new Uint8Array(16)), b => ALPHABET[b % 36]).join('')}`

export interface WithRequestId {
  requestId: string
  [field: string]: unknown
}

function needsRequestId<T extends WithRequestId>(input: T): T {
  if (!input || typeof input.requestId !== 'string' || !input.requestId) {
    throw new TypeError('Make a requestId with newRequestId() once per user action and pass the same one on a retry.')
  }
  return input
}

const segment = (value: string | number): string => encodeURIComponent(String(value))

export function fileNameOf(disposition: string | null | undefined): string | null {
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition ?? '')?.[1]
  if (encoded) {
    try {
      return decodeURIComponent(encoded.trim())
    } catch {}
  }
  return /filename="([^"]*)"/i.exec(disposition ?? '')?.[1] || null
}

type Fetch = (input: string, init: RequestInit) => Promise<Response>

export interface ApiOptions {
  fetch?: Fetch
  EventSource?: typeof globalThis.EventSource
  XMLHttpRequest?: typeof globalThis.XMLHttpRequest | undefined
  base?: string
  link?: (url: string) => string
  onSignedOut?: () => void
}

export interface RequestOptions {
  json?: unknown
  signal?: AbortSignal | undefined
  keepalive?: boolean | undefined
}

export interface ReadOptions {
  signal?: AbortSignal | undefined
}

export interface UploadOptions {
  idempotencyKey?: string
  onProgress?: (progress: { loaded: number, total: number }) => void
  signal?: AbortSignal
  name?: string
}

export interface Download {
  blob: Blob
  name: string | null
}

type Fields = { [field: string]: unknown }

const errorOf = (body: unknown): { code?: unknown, message?: unknown } | null => {
  if (!body || typeof body !== 'object' || !('error' in body)) return null
  const error = body.error
  return error && typeof error === 'object' ? error : null
}

const STREAM_AGAIN_MS = [2000, 5000, 15_000, 30_000]

type WaitingChoice = Pick<WaitingAnswer, 'state' | 'reason' | 'revision'>
const seenOnPage = ({ state, reason, revision }: WaitingChoice) => revision ? { state, reason, revision } : {}

export function createApi({
  fetch = (input, init) => globalThis.fetch(input, init),
  XMLHttpRequest = globalThis.XMLHttpRequest,
  EventSource = globalThis.EventSource,
  base = '/api',
  link = url => url,
  onSignedOut = () => location.replace('/login'),
}: ApiOptions = {}) {
  let signedOut = false

  function refuse(status: number, body: unknown): ApiError {
    if (status === 401 && !signedOut) {
      signedOut = true
      onSignedOut()
    }
    const error = errorOf(body)
    const code = typeof error?.code === 'string' ? error.code : status === 401 ? 'unauthenticated' : `http_${status}`
    const said = typeof error?.message === 'string' && !cameWithoutWords(error.code) ? error.message : ''
    return new ApiError({ code, message: said || wordsFor(status), status, wordless: !said })
  }

  const unreachable = () => new ApiError({ code: 'network', message: UNREACHABLE, status: 0 })
  const aborted = (error: unknown) => !!error && typeof error === 'object' && 'name' in error && error.name === 'AbortError'

  async function request<T = unknown>(method: string, path: string, { json = method === 'GET' ? undefined : {}, signal, keepalive }: RequestOptions = {}): Promise<T> {
    const headers: { [name: string]: string } = { accept: 'application/json' }
    const init: RequestInit = { method, credentials: 'same-origin', cache: 'no-store', headers, signal }
    if (keepalive) init.keepalive = true
    if (json !== undefined) {
      headers['content-type'] = 'application/json'
      init.body = JSON.stringify(json)
    }
    let res: Response
    try {
      res = await fetch(base + path, init)
    } catch (error) {
      if (aborted(error)) throw error
      throw unreachable()
    }
    const body: unknown = res.status === 204 ? null : await res.json().catch(() => null)
    if (!res.ok) throw refuse(res.status, body)
    return body as T
  }

  async function download(path: string, { signal }: ReadOptions = {}): Promise<Download> {
    let res: Response
    try {
      res = await fetch(base + path, { method: 'GET', credentials: 'same-origin', cache: 'no-store', signal })
    } catch (error) {
      if (aborted(error)) throw error
      throw unreachable()
    }
    if (!res.ok) throw refuse(res.status, await res.json().catch(() => null))
    return { blob: await res.blob(), name: fileNameOf(res.headers.get('content-disposition')) }
  }

  function stream(path: string, hear: Record<string, (data: unknown) => void>): () => void {
    let source: EventSource | null = null
    let timer: ReturnType<typeof setTimeout> | undefined
    let tries = 0
    const open = () => {
      const opened = new EventSource(base + path, { withCredentials: true })
      source = opened
      for (const [name, tell] of Object.entries(hear)) opened.addEventListener(name, event => {
        tries = 0
        tell(JSON.parse(event.data as string))
      })
      opened.addEventListener('error', () => {
        if (opened.readyState === opened.CLOSED) timer = setTimeout(open, STREAM_AGAIN_MS[Math.min(tries++, STREAM_AGAIN_MS.length - 1)])
      })
    }
    open()
    return () => {
      clearTimeout(timer)
      source?.close()
    }
  }

  function upload(file: Blob, { idempotencyKey = newRequestId('upload'), onProgress, signal, name }: UploadOptions = {}): Promise<unknown> {
    if (!XMLHttpRequest) throw new TypeError('Uploading needs XMLHttpRequest for progress.')
    const Request = XMLHttpRequest
    return new Promise((resolve, reject) => {
      const xhr = new Request()
      xhr.open('POST', `${base}/files`)
      xhr.withCredentials = true
      xhr.responseType = 'text'
      xhr.setRequestHeader('accept', 'application/json')
      xhr.setRequestHeader('idempotency-key', idempotencyKey)
      if (onProgress) {
        xhr.upload.onprogress = event => {
          if (event.lengthComputable) onProgress({ loaded: event.loaded, total: event.total })
        }
      }
      const abort = () => xhr.abort()
      signal?.addEventListener('abort', abort, { once: true })
      const done = () => signal?.removeEventListener('abort', abort)
      xhr.onerror = () => {
        done()
        reject(unreachable())
      }
      xhr.onabort = () => {
        done()
        reject(new DOMException('The upload was stopped.', 'AbortError'))
      }
      xhr.onload = () => {
        done()
        let body: unknown = null
        try {
          body = xhr.responseText ? JSON.parse(xhr.responseText) : null
        } catch {}
        if (xhr.status >= 200 && xhr.status < 300) resolve(body)
        else reject(refuse(xhr.status, body))
      }
      const form = new FormData()
      if (name === undefined) form.append('file', file)
      else form.append('file', file, name)
      xhr.send(form)
    })
  }

  const asking = new Map<string, Promise<Fields>>()

  type FileSource = string | { documentId: string; version: number }

  function filePath(fileId: string, source?: FileSource) {
    const path = `/files/${segment(fileId)}`
    if (source === undefined) return path
    if (typeof source === 'string') return `/bot/entries/${segment(source)}` + path
    return `/documents/${segment(source.documentId)}/versions/${segment(source.version)}` + path
  }

  function askText(path: string): Promise<Fields> {
    const joined = asking.get(path)
    if (joined) return joined
    const asked = request<Fields>('GET', `${path}/text`).finally(() => asking.delete(path))
    asking.set(path, asked)
    return asked
  }

  async function text(fileId: string, { signal, once, entry }: ReadOptions & { once?: boolean; entry?: string | undefined } = {}): Promise<Fields> {
    for (;;) {
      signal?.throwIfAborted()
      const answer = await askText(filePath(fileId, entry))
      signal?.throwIfAborted()
      if (once || answer['reading'] !== true) return answer
    }
  }

  return {
    request,
    stream,
    files: {
      upload,
      downloadUrl: (fileId: string, source?: FileSource) => link(base + filePath(fileId, source)),
      read: async (fileId: string, options?: ReadOptions) => (await download(`/files/${segment(fileId)}`, options)).blob,
      text,
    },
    machines: {
      pairingCode: () => request<Fields>('POST', '/machines/pairing'),
      list: async (options?: ReadOptions) => (await request<{ computers: Fields[] }>('GET', '/machines', options)).computers,
      remove: async (machineId: string) => {
        await request('DELETE', `/machines/${segment(machineId)}`)
      },
      setPaused: async (machineId: string, paused: boolean) => (await request<{ computer: Fields }>('PUT', `/machines/${segment(machineId)}/paused`, { json: { paused } })).computer,
      look: async (machineId: string) => {
        await request('POST', `/machines/${segment(machineId)}/look`)
      },
      answerSame: async (machineId: string, earlier: string, same: boolean) => {
        await request('POST', `/machines/${segment(machineId)}/same`, { json: { earlier, same } })
      },
      setAtOnce: async (machineId: string, atOnce: number) => (await request<{ computer: Fields }>('PUT', `/machines/${segment(machineId)}/at-once`, { json: { atOnce } })).computer,
      setAudience: async (machineId: string, audience: { kind: 'person' | 'workspace' } | { kind: 'team'; team: string }) => {
        await request('PUT', `/machines/${segment(machineId)}/audience`, { json: audience })
      },
      answerAudience: async (machineId: string, yes: boolean, requestedAt: string) => {
        await request('POST', `/machines/${segment(machineId)}/audience/answer`, { json: { yes, requestedAt } })
      },
      setSource: async (machineId: string, sourceId: string, on: boolean) => {
        await request('PUT', `/machines/${segment(machineId)}/sources/${segment(sourceId)}`, { json: { on } })
      },
      connectAccount: async (machineId: string, input: Pick<AgentAccount, 'agent' | 'method' | 'label' | 'person'>) => (await request<{ account: AgentAccount }>('POST', `/machines/${segment(machineId)}/accounts`, { json: input })).account,
      disconnectAccount: async (machineId: string, accountId: string) => {
        await request('DELETE', `/machines/${segment(machineId)}/accounts/${segment(accountId)}`)
      },
    },
    sessions: {
      list: async (options?: ReadOptions) => (await request<{ sessions: DeviceSession[] }>('GET', '/auth/sessions', options)).sessions,
      end: async (sessionId: string) => {
        try {
          await request('DELETE', `/auth/sessions/${segment(sessionId)}`)
        } catch (error) {
          if (!(error instanceof ApiError) || error.status !== 404) throw error
        }
      },
      endOthers: async () => {
        await request('DELETE', '/auth/sessions')
      },
    },
    runs: {
      resolve: (ask: RunsAsk) => request<SourceAnswer>('POST', '/runs/resolve', { json: ask }),
      start: async (input: RunMessage) => {
        const { run, waiting } = await request<{ run?: Fields; waiting?: WaitingAnswer }>('POST', '/runs', { json: needsRequestId(input) })
        return run ?? { waiting }
      },
      waiting: {
        read: (id: string) => request<WaitingText>('GET', `/runs/waiting/${segment(id)}`),
        send: (id: string, seen: WaitingChoice) => request<WaitingAnswer>('POST', `/runs/waiting/${segment(id)}/send`, { json: seenOnPage(seen) }),
        now: (id: string, seen: WaitingChoice) => request<WaitingAnswer>('POST', `/runs/waiting/${segment(id)}/now`, { json: seenOnPage(seen) }),
        remove: (id: string) => request<WaitingText>('POST', `/runs/waiting/${segment(id)}/remove`),
      },
      get: async (runId: string, options?: ReadOptions) => (await request<{ run: Fields }>('GET', `/runs/${segment(runId)}`, options)).run,
      events: (runId: string, after = 0, { wait, ...options }: ReadOptions & { wait?: boolean | undefined } = {}) => request<Fields>('GET', `/runs/${segment(runId)}/events?after=${Math.max(0, Math.floor(after))}${wait ? '&wait=1' : ''}`, options),
      allowWeb: async (chatId: string, allowed: boolean) => {
        await request('POST', `/runs/chats/${segment(chatId)}/web`, { json: { requestId: newRequestId('web'), allowed } })
      },
      stop: async (runId: string) => (await request<{ run: Fields }>('POST', `/runs/${segment(runId)}/stop`)).run,
      answer: async (runId: string, input: RunMessage) => (await request<{ run: Fields }>('POST', `/runs/${segment(runId)}/answer`, { json: needsRequestId(input) })).run,
      rerun: async (runId: string, input: WithRequestId) => (await request<{ run: Fields }>('POST', `/runs/${segment(runId)}/rerun`, { json: needsRequestId(input) })).run,
      move: async (runId: string, pick: SourcePick) => (await request<{ run: Fields }>('POST', `/runs/${segment(runId)}/move`, { json: { pick } })).run,
      cancelMove: async (runId: string, moveId?: string) => (await request<{ run: Fields }>('POST', `/runs/${segment(runId)}/move/cancel`, { json: { moveId } })).run,
    },
    issues: {
      allowWeb: async (issueId: string, allowed: boolean) => {
        await request('POST', `/issues/${segment(issueId)}/web`, { json: { requestId: newRequestId('web'), allowed } })
      },
    },
    documents: {
      save: async (documentId: string, input: WithRequestId, options: { keepalive?: boolean } = {}) => request<Fields>('POST', `/documents/${segment(documentId)}/save`, { json: needsRequestId(input), keepalive: options.keepalive }),
      versions: async (documentId: string, options?: ReadOptions) => (await request<{ versions: Fields[] }>('GET', `/documents/${segment(documentId)}/versions`, options)).versions,
      version: async (documentId: string, n: number, options?: ReadOptions) => (await request<{ version: Fields }>('GET', `/documents/${segment(documentId)}/versions/${segment(n)}`, options)).version,
      restore: async (documentId: string, n: number, input: WithRequestId & { keepTitle?: boolean | undefined; rev?: number | undefined }) => request<Fields>('POST', `/documents/${segment(documentId)}/versions/${segment(n)}/restore`, { json: needsRequestId(input) }),
      allowWeb: async (documentId: string, allowed: boolean, seen: number) => {
        await request('POST', `/documents/${segment(documentId)}/web`, { json: { requestId: newRequestId('web'), allowed, seen } })
      },
      answerProposal: async (documentId: string, n: number, proposalId: string, decision: 'accept' | 'decline' | 'reopen', person: string) => (await request<{ proposal: ProposedIssue }>('POST', `/documents/${segment(documentId)}/versions/${segment(n)}/proposals/${segment(proposalId)}`, { json: { decision, person } })).proposal,
      editSlide: (documentId: string, edit: SlideEdit, { requestId, keepalive }: { requestId: string, keepalive?: boolean }) => request<SlideEditResult>('POST', `/documents/${segment(documentId)}/slides/edit`, { json: needsRequestId({ requestId, edit }), keepalive }),
      ask: async (documentId: string, input: WithRequestId) => (await request<{ run: Fields }>('POST', `/documents/${segment(documentId)}/ask`, { json: needsRequestId(input) })).run,
      exportUrl: (documentId: string) => link(`${base}/documents/${segment(documentId)}/export`),
      export: (documentId: string, options?: ReadOptions, query = '') => download(`/documents/${segment(documentId)}/export${query}`, options),
    },
    channels: {
      state: (options?: ReadOptions) => request<Fields>('GET', '/channels', options),
      addSender: async (address: string) => (await request<{ sender: Fields }>('POST', '/channels/email/senders', { json: { address } })).sender,
      held: async (options?: ReadOptions) => (await request<{ held: Fields[] }>('GET', '/channels/email/held', options)).held,
      allowHeld: async (id: string) => (await request<{ sender: Fields }>('POST', `/channels/email/held/${segment(id)}/allow`)).sender,
      removeSender: async (address: string) => {
        await request('DELETE', `/channels/email/senders/${segment(address)}`)
      },
      connectTelegram: async (token: string) => (await request<{ bot: Fields }>('POST', '/channels/telegram/bot', { json: { token } })).bot,
      telegramPoints: async (options?: ReadOptions) => (await request<{ points: string }>('GET', '/channels/telegram/bot/points', options)).points,
      disconnectTelegram: async () => {
        await request('DELETE', '/channels/telegram/bot')
      },
    },
  }
}

export type Api = ReturnType<typeof createApi>
