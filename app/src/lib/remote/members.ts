import { ApiError } from './api.ts'

type Role = 'Admin' | 'Member'
type Invitation = { id: string; address: string; role: Role; factory?: true; inviter: string | null; sent: string; ends: string }
type Answer = { status: 'invalid_name'; message: string } | { status: 'sent' | 'member' | 'full' | 'invalid' } | { status: 'wait'; retryAfter: number }
type Send = (url: string, init: RequestInit) => Promise<Response>
const invitations = '/api/members/invitations'

export function createMembers(send: Send, onSignedOut: () => void) {
  async function request<T>(method: string, path: string, body?: object, revision?: number): Promise<T> {
    const response = await send(path, {
      method, cache: 'no-store', credentials: 'same-origin',
      ...(method !== 'GET' && { headers: { 'content-type': 'application/json', ...(revision !== undefined && { 'if-match': `"${revision}"` }) } }),
      ...(body && { body: JSON.stringify(body) }),
    })
    const data = await response.json().catch(() => null)
    if (response.status === 401) onSignedOut()
    if (response.status !== 200 || !data) {
      const error = new ApiError({ status: response.status, code: data?.error?.code ?? 'unavailable', message: data?.error?.message })
      throw Object.assign(error, { retryAfter: Number(response.headers.get('retry-after') || data?.error?.retryAfter) || 60 })
    }
    return data as T
  }

  async function change(id: string, body?: { role: Role } | { factory: boolean }, revision?: number) {
    const result = await request<{ ok: boolean }>(body ? 'PATCH' : 'DELETE', '/api/members/' + encodeURIComponent(id), body, revision)
    if (result.ok !== true) throw new Error('Unexpected membership status')
  }

  return {
    setRole: (id: string, role: Role, revision?: number) => change(id, { role }, revision),
    setFactory: (id: string, factory: boolean, revision?: number) => change(id, { factory }, revision),
    remove: (id: string, revision?: number) => change(id, undefined, revision),
    async pending() {
      const { invitations: list } = await request<{ invitations: Invitation[] }>('GET', invitations)
      if (!Array.isArray(list)) throw new Error('Invalid invitations')
      return list
    },
    async invite(address: string, role: Role, name?: string, factory?: boolean): Promise<Answer> {
      try {
        return await request<Answer>('POST', invitations, { address, role, name, ...(factory && { factory }) })
      } catch (error) {
        if (error instanceof ApiError && error.status === 400 && error.code === 'invalid_name') return { status: 'invalid_name', message: error.message }
        if (error instanceof ApiError && error.status === 429 && 'retryAfter' in error) return { status: 'wait', retryAfter: Number(error.retryAfter) }
        throw error
      }
    },
    async withdraw(id: string) {
      const result = await request<{ status: string }>('DELETE', invitations + '/' + encodeURIComponent(id))
      if (result.status !== 'withdrawn') throw new Error('Unexpected invitation status')
    },
  }
}
