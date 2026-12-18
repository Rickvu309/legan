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
]

const UNREACHABLE = 'Legan can’t be reached right now. Check your connection, then try again.'

export class ApiError extends Error {
  constructor({ code, message, status }) {
    super(message || code)
    this.name = 'ApiError'
    this.code = code
    this.status = status
  }

  get network() {
    return this.code === 'network'
  }

  get signedOut() {
    return this.status === 401
  }
}

export const refusedForNow = error => error?.code === 'network' || error?.status >= 500 || error?.status === 408 || error?.status === 429

const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz'
export const newRequestId = (prefix = 'req') => `${prefix}-${Date.now().toString(36)}-${Array.from(crypto.getRandomValues(new Uint8Array(16)), b => ALPHABET[b % 36]).join('')}`

function needsRequestId(input) {
  if (!input || typeof input.requestId !== 'string' || !input.requestId) {
    throw new TypeError('Make a requestId with newRequestId() once per user action and pass the same one on a retry.')
  }
  return input
}

const segment = value => encodeURIComponent(String(value))

export function fileNameOf(disposition) {
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition ?? '')?.[1]
  if (encoded) {
    try {
      return decodeURIComponent(encoded.trim())
    } catch {}
  }
  return /filename="([^"]*)"/i.exec(disposition ?? '')?.[1] || null
}

export function createApi({
  fetch = (...args) => globalThis.fetch(...args),
  XMLHttpRequest = globalThis.XMLHttpRequest,
  base = '/api',
  onSignedOut = () => location.replace('/login'),
} = {}) {
  let signedOut = false

  function refuse(status, body) {
    if (status === 401 && !signedOut) {
      signedOut = true
      onSignedOut()
    }
    const error = body && typeof body === 'object' ? body.error : null
    return new ApiError({
      code: typeof error?.code === 'string' ? error.code : status === 401 ? 'unauthenticated' : `http_${status}`,
      message: typeof error?.message === 'string' ? error.message : '',
      status,
    })
  }

  const unreachable = () => new ApiError({ code: 'network', message: UNREACHABLE, status: 0 })

  async function request(method, path, { json = method === 'GET' ? undefined : {}, signal, keepalive } = {}) {
    const init = { method, credentials: 'same-origin', cache: 'no-store', headers: { accept: 'application/json' }, signal }
    if (keepalive) init.keepalive = true
    if (json !== undefined) {
      init.headers['content-type'] = 'application/json'
      init.body = JSON.stringify(json)
    }
    let res
    try {
      res = await fetch(base + path, init)
    } catch (error) {
      if (error?.name === 'AbortError') throw error
      throw unreachable()
    }
    const body = res.status === 204 ? null : await res.json().catch(() => null)
    if (!res.ok) throw refuse(res.status, body)
    return body
  }

  async function download(path, { signal } = {}) {
    let res
    try {
      res = await fetch(base + path, { method: 'GET', credentials: 'same-origin', cache: 'no-store', signal })
    } catch (error) {
      if (error?.name === 'AbortError') throw error
      throw unreachable()
    }
    if (!res.ok) throw refuse(res.status, await res.json().catch(() => null))
    return { blob: await res.blob(), name: fileNameOf(res.headers.get('content-disposition')) }
  }

  function upload(file, { idempotencyKey = newRequestId('upload'), onProgress, signal, name } = {}) {
    if (!XMLHttpRequest) throw new TypeError('Uploading needs XMLHttpRequest for progress.')
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest()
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
        let body = null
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
      downloadUrl: fileId => `${base}/files/${segment(fileId)}`,
      text: (fileId, options) => request('GET', `/files/${segment(fileId)}/text`, options),
    },
    machines: {
      pairingCode: () => request('POST', '/machines/pairing'),
      list: async options => (await request('GET', '/machines', options)).computers,
      remove: async machineId => {
        await request('DELETE', `/machines/${segment(machineId)}`)
      },
    },
    runs: {
      start: async input => (await request('POST', '/runs', { json: needsRequestId(input) })).run,
      get: async (runId, options) => (await request('GET', `/runs/${segment(runId)}`, options)).run,
      events: (runId, after = 0, options) => request('GET', `/runs/${segment(runId)}/events?after=${Math.max(0, Math.floor(after))}`, options),
      stop: async runId => (await request('POST', `/runs/${segment(runId)}/stop`)).run,
      answer: async (runId, input) => (await request('POST', `/runs/${segment(runId)}/answer`, { json: needsRequestId(input) })).run,
      rerun: async (runId, input) => (await request('POST', `/runs/${segment(runId)}/rerun`, { json: needsRequestId(input) })).run,
    },
    documents: {
      save: async (documentId, input, options = {}) => request('POST', `/documents/${segment(documentId)}/save`, { json: needsRequestId(input), keepalive: options.keepalive }),
      versions: async (documentId, options) => (await request('GET', `/documents/${segment(documentId)}/versions`, options)).versions,
      version: async (documentId, n, options) => (await request('GET', `/documents/${segment(documentId)}/versions/${segment(n)}`, options)).version,
      restore: async (documentId, n, input) => request('POST', `/documents/${segment(documentId)}/versions/${segment(n)}/restore`, { json: needsRequestId(input) }),
      ask: async (documentId, input) => (await request('POST', `/documents/${segment(documentId)}/ask`, { json: needsRequestId(input) })).run,
      exportUrl: documentId => `${base}/documents/${segment(documentId)}/export`,
      export: (documentId, options) => download(`/documents/${segment(documentId)}/export`, options),
    },
    channels: {
      state: options => request('GET', '/channels', options),
      addSender: async address => (await request('POST', '/channels/email/senders', { json: { address } })).sender,
      held: async options => (await request('GET', '/channels/email/held', options)).held,
      allowHeld: async id => (await request('POST', `/channels/email/held/${segment(id)}/allow`)).sender,
      removeSender: async address => {
        await request('DELETE', `/channels/email/senders/${segment(address)}`)
      },
      connectTelegram: async token => (await request('POST', '/channels/telegram/bot', { json: { token } })).bot,
      disconnectTelegram: async () => {
        await request('DELETE', '/channels/telegram/bot')
      },
    },
  }
}
