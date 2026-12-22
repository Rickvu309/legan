import type { AgentAccount, Blueprint, Criterion, CriterionVerdict, GuidanceNote, Requirement, SlideEdit, SlideEditResult, SpecProposal, SpecRevisionContent, WorkAttempt, WorkAttemptContent, WorkDelivery, WorkOrder, WorkReview, WorkTargets } from '../../../../shared/index.ts'

export const FILE_REFUSALS = [
  'file_too_large',
  'file_empty',
  'file_missing',
  'too_many_files',
  'multipart_invalid',
  'multipart_required',
  'idempotency_key_invalid',
  'file_type_unsupported',
  'file_not_found',
] as const

const UNREACHABLE = 'Legan can’t be reached right now. Check your connection, then try again.'

export interface ApiErrorFields {
  code: string
  message?: string
  status: number
}

export class ApiError extends Error {
  code: string
  status: number

  constructor({ code, message, status }: ApiErrorFields) {
    super(message || code)
    this.name = 'ApiError'
    this.code = code
    this.status = status
  }

  get network(): boolean {
    return this.code === 'network'
  }

  get signedOut(): boolean {
    return this.status === 401
  }
}

interface MaybeRefusal {
  code?: unknown
  status?: unknown
}

export const refusedForNow = (error: unknown): boolean => {
  if (!error || typeof error !== 'object') return false
  const { code, status } = error as MaybeRefusal
  return code === 'network' || (typeof status === 'number' && (status >= 500 || status === 408 || status === 429))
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
  XMLHttpRequest?: typeof globalThis.XMLHttpRequest | undefined
  base?: string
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

export type ReviewRequest = WithRequestId & {
  after: string | null
  decision: WorkReview['decision']
  acceptUnproved: boolean
  changesShown: boolean
  note: string
  criteria: CriterionVerdict[]
  change?: Pick<SpecProposal, 'kind' | 'of' | 'title' | 'body' | 'criteria' | 'why'>
  lesson?: string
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

export function createApi({
  fetch = (input, init) => globalThis.fetch(input, init),
  XMLHttpRequest = globalThis.XMLHttpRequest,
  base = '/api',
  onSignedOut = () => location.replace('/login'),
}: ApiOptions = {}) {
  let signedOut = false

  function refuse(status: number, body: unknown): ApiError {
    if (status === 401 && !signedOut) {
      signedOut = true
      onSignedOut()
    }
    const error = errorOf(body)
    return new ApiError({
      code: typeof error?.code === 'string' ? error.code : status === 401 ? 'unauthenticated' : `http_${status}`,
      message: typeof error?.message === 'string' ? error.message : '',
      status,
    })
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

  return {
    request,
    files: {
      upload,
      downloadUrl: (fileId: string) => `${base}/files/${segment(fileId)}`,
      read: async (fileId: string, options?: ReadOptions) => (await download(`/files/${segment(fileId)}`, options)).blob,
      text: (fileId: string, options?: ReadOptions) => request<Fields>('GET', `/files/${segment(fileId)}/text`, options),
    },
    machines: {
      pairingCode: () => request<Fields>('POST', '/machines/pairing'),
      list: async (options?: ReadOptions) => (await request<{ computers: Fields[] }>('GET', '/machines', options)).computers,
      remove: async (machineId: string) => {
        await request('DELETE', `/machines/${segment(machineId)}`)
      },
      setPaused: async (machineId: string, paused: boolean) => (await request<{ computer: Fields }>('PUT', `/machines/${segment(machineId)}/paused`, { json: { paused } })).computer,
      connectAccount: async (machineId: string, input: Pick<AgentAccount, 'agent' | 'method' | 'label' | 'person'>) => (await request<{ account: AgentAccount }>('POST', `/machines/${segment(machineId)}/accounts`, { json: input })).account,
      disconnectAccount: async (machineId: string, accountId: string) => {
        await request('DELETE', `/machines/${segment(machineId)}/accounts/${segment(accountId)}`)
      },
      targets: (repository: string | null, options?: ReadOptions) => request<WorkTargets>('GET', `/machines/targets${repository ? `?repository=${encodeURIComponent(repository)}` : ''}`, options),
    },
    runs: {
      start: async (input: WithRequestId) => (await request<{ run: Fields }>('POST', '/runs', { json: needsRequestId(input) })).run,
      get: async (runId: string, options?: ReadOptions) => (await request<{ run: Fields }>('GET', `/runs/${segment(runId)}`, options)).run,
      events: (runId: string, after = 0, { wait, ...options }: ReadOptions & { wait?: boolean | undefined } = {}) => request<Fields>('GET', `/runs/${segment(runId)}/events?after=${Math.max(0, Math.floor(after))}${wait ? '&wait=1' : ''}`, options),
      stop: async (runId: string) => (await request<{ run: Fields }>('POST', `/runs/${segment(runId)}/stop`)).run,
      answer: async (runId: string, input: WithRequestId) => (await request<{ run: Fields }>('POST', `/runs/${segment(runId)}/answer`, { json: needsRequestId(input) })).run,
      rerun: async (runId: string, input: WithRequestId) => (await request<{ run: Fields }>('POST', `/runs/${segment(runId)}/rerun`, { json: needsRequestId(input) })).run,
    },
    documents: {
      save: async (documentId: string, input: WithRequestId, options: { keepalive?: boolean } = {}) => request<Fields>('POST', `/documents/${segment(documentId)}/save`, { json: needsRequestId(input), keepalive: options.keepalive }),
      versions: async (documentId: string, options?: ReadOptions) => (await request<{ versions: Fields[] }>('GET', `/documents/${segment(documentId)}/versions`, options)).versions,
      version: async (documentId: string, n: number, options?: ReadOptions) => (await request<{ version: Fields }>('GET', `/documents/${segment(documentId)}/versions/${segment(n)}`, options)).version,
      restore: async (documentId: string, n: number, input: WithRequestId) => request<Fields>('POST', `/documents/${segment(documentId)}/versions/${segment(n)}/restore`, { json: needsRequestId(input) }),
      editSlide: (documentId: string, edit: SlideEdit, { requestId, keepalive }: { requestId: string, keepalive?: boolean }) => request<SlideEditResult>('POST', `/documents/${segment(documentId)}/slides/edit`, { json: needsRequestId({ requestId, edit }), keepalive }),
      ask: async (documentId: string, input: WithRequestId) => (await request<{ run: Fields }>('POST', `/documents/${segment(documentId)}/ask`, { json: needsRequestId(input) })).run,
      exportUrl: (documentId: string) => `${base}/documents/${segment(documentId)}/export`,
      export: (documentId: string, options?: ReadOptions, query = '') => download(`/documents/${segment(documentId)}/export${query}`, options),
    },
    factory: {
      createRequirement: async (input: WithRequestId) => (await request<{ requirement: Requirement }>('POST', '/factory/requirements', { json: needsRequestId(input) })).requirement,
      createBlueprint: async (input: WithRequestId) => (await request<{ blueprint: Blueprint }>('POST', '/factory/blueprints', { json: needsRequestId(input) })).blueprint,
      approveBlueprint: async (id: string, input: WithRequestId) => (await request<{ blueprint: Blueprint }>('POST', `/factory/blueprints/${segment(id)}/approve`, { json: needsRequestId(input) })).blueprint,
      revision: async (id: string, n: number, options?: ReadOptions) => (await request<{ revision: SpecRevisionContent }>('GET', `/factory/revisions/${segment(id)}/${segment(n)}`, options)).revision,
      createWorkOrder: async (input: WithRequestId) => (await request<{ workOrder: WorkOrder }>('POST', '/factory/work-orders', { json: needsRequestId(input) })).workOrder,
      changeWorkOrder: async (id: string, change: 'ready' | 'draft' | 'cancel' | 'reopen', input: WithRequestId) => (await request<{ workOrder: WorkOrder }>('POST', `/factory/work-orders/${segment(id)}/${change}`, { json: needsRequestId(input) })).workOrder,
      moveWorkOrder: async (id: string, input: WithRequestId & { revision: number, criteria?: Criterion[] }) => (await request<{ workOrder: WorkOrder }>('POST', `/factory/work-orders/${segment(id)}/pins`, { json: needsRequestId(input) })).workOrder,
      reviewAttempt: async (id: string, input: ReviewRequest) => (await request<{ review: WorkReview }>('POST', `/factory/attempts/${segment(id)}/review`, { json: needsRequestId(input) })).review,
      decideProposal: async (id: string, decision: 'accept' | 'dismiss', input: WithRequestId & { mark?: string }) => (await request<{ proposal: SpecProposal }>('POST', `/factory/proposals/${segment(id)}/${decision}`, { json: needsRequestId(input) })).proposal,
      decideGuidance: async (id: string, decision: 'keep' | 'dismiss', input: WithRequestId) => (await request<{ note: GuidanceNote }>('POST', `/factory/guidance/${segment(id)}/${decision}`, { json: needsRequestId(input) })).note,
      startAttempt: async (id: string, input: WithRequestId & { machine: string, account: string, model: string | null }) => (await request<{ attempt: WorkAttempt }>('POST', `/factory/work-orders/${segment(id)}/attempts`, { json: needsRequestId(input) })).attempt,
      attempt: async (id: string, options?: ReadOptions) => (await request<{ attempt: WorkAttemptContent }>('GET', `/factory/attempts/${segment(id)}`, options)).attempt,
      pullRequestText: async (attemptId: string, options?: ReadOptions) => (await request<{ pullRequest: { title: string; body: string; branch: string; head: string; redacted: boolean } }>('GET', `/factory/attempts/${segment(attemptId)}/pull-request`, options)).pullRequest,
      deliverAttempt: async (attemptId: string, input: WithRequestId) => (await request<{ delivery: WorkDelivery }>('POST', `/factory/attempts/${segment(attemptId)}/deliver`, { json: needsRequestId(input) })).delivery,
      refreshDelivery: async (deliveryId: string, input: WithRequestId) => (await request<{ run: string }>('POST', `/factory/deliveries/${segment(deliveryId)}/refresh`, { json: needsRequestId(input) })).run,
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
      disconnectTelegram: async () => {
        await request('DELETE', '/channels/telegram/bot')
      },
    },
  }
}

export type Api = ReturnType<typeof createApi>
