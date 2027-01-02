type Level = 'read' | 'suggest' | 'act' | 'full'
type Allowed = { level: Level; projects: 'all' | readonly string[]; repositories: 'all' | readonly string[] }
type Choice = Allowed & { workspace: string }
type Answer = { ok: true; data: unknown } | { ok: false; status: number; code: string; message: string }
type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE'
type Request = { method: Method; headers: Record<string, string>; credentials: 'same-origin'; cache: 'no-store'; body?: string }
type Send = (url: string, init: Request) => Promise<Pick<Response, 'ok' | 'status' | 'json'>>

export function createGrantsApi(send: Send = (url, init) => fetch(url, init)) {
  const request = async (method: Method, path: string, body?: unknown): Promise<Answer> => {
    try {
      const sends = body !== undefined
      const response = await send(`/api/grants${path}`, { method, headers: { accept: 'application/json', ...(method !== 'GET' && { 'content-type': 'application/json' }) }, credentials: 'same-origin', cache: 'no-store', ...(sends && { body: JSON.stringify(body) }) })
      const data: unknown = await response.json().catch(() => null)
      if (response.ok) return { ok: true, data }
      const { code = 'unknown', message = '' } = (data as { error?: { code?: string; message?: string } } | null)?.error ?? {}
      return { ok: false, status: response.status, code, message }
    } catch {
      return { ok: false, status: 0, code: 'network', message: '' }
    }
  }
  const connection = (id: string) => `/connections/${encodeURIComponent(id)}`
  return {
    ask: (query: string) => request('POST', '/ask', { query }),
    open: (ask: string, workspace?: string) => request('POST', '/open', { ask, workspace }),
    answer: (ask: string, choice: Choice | null) => request('POST', '/answer', { ask, choice }),
    address: () => request('GET', ''),
    connections: () => request('GET', '/connections?history=yes'),
    actions: (id: string) => request('GET', `${connection(id)}/actions`),
    undo: (id: string, target: string) => request('POST', `${connection(id)}/undo`, { target }),
    change: (id: string, seen: string, allowed: Allowed) => request('PATCH', connection(id), { ...allowed, seen }),
    disconnect: (id: string) => request('DELETE', connection(id)),
  }
}
