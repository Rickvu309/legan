export function createAuthApi({ fetch: fetchImpl = (...args) => globalThis.fetch(...args), base = '/api' } = {}) {
  async function call(method, path, body) {
    const init = { method, headers: { accept: 'application/json' }, credentials: 'same-origin', cache: 'no-store' }
    if (body !== undefined) {
      init.headers['content-type'] = 'application/json'
      init.body = JSON.stringify(body)
    }
    let response
    try {
      response = await fetchImpl(base + path, init)
    } catch {
      return { ok: false, status: 0, code: 'network' }
    }
    const data = response.status === 204 ? null : await response.json().catch(() => null)
    if (response.ok) return { ok: true, status: response.status, data }
    const retryAfter = Number(response.headers.get('retry-after')) || 0
    return { ok: false, status: response.status, code: data?.error?.code || 'unknown', retryAfter, message: data?.error?.message || '', suggestion: data?.error?.suggestion || null }
  }
  return {
    session: () => call('GET', '/auth/session'),
    start: email => call('POST', '/auth/start', { email }),
    verify: proof => call('POST', '/auth/verify', proof),
    workspace: details => call('POST', '/auth/workspace', details),
  }
}
