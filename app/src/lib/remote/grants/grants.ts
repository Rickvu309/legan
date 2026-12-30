type Level = 'read' | 'suggest' | 'act' | 'full'
type Choice = { workspace: string; level: Level; projects: 'all' | readonly string[]; repositories: 'all' | readonly string[] }
type Answer = { ok: true; data: unknown } | { ok: false; status: number; code: string; message: string }
type Request = { method: 'POST'; headers: Record<string, string>; credentials: 'same-origin'; cache: 'no-store'; body: string }
type Send = (url: string, init: Request) => Promise<Pick<Response, 'ok' | 'status' | 'json'>>

export function createGrantsApi(send: Send = (url, init) => fetch(url, init)) {
  const post = async (step: string, body: unknown): Promise<Answer> => {
    try {
      const response = await send(`/api/grants/${step}`, { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/json' }, credentials: 'same-origin', cache: 'no-store', body: JSON.stringify(body) })
      const data: unknown = await response.json().catch(() => null)
      if (response.ok) return { ok: true, data }
      const { code = 'unknown', message = '' } = (data as { error?: { code?: string; message?: string } } | null)?.error ?? {}
      return { ok: false, status: response.status, code, message }
    } catch {
      return { ok: false, status: 0, code: 'network', message: '' }
    }
  }
  return {
    ask: (query: string) => post('ask', { query }),
    open: (ask: string, workspace?: string) => post('open', { ask, workspace }),
    answer: (ask: string, choice: Choice | null) => post('answer', { ask, choice }),
  }
}
