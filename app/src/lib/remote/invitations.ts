import { slugShaped } from '../address.ts'

type Invitation = { id: string; workspace: string; role: 'Admin' | 'Member'; factory?: true; inviter: string | null; ends: string }
type Inbox = { name: string | null; invitations: Invitation[] }
type Decision = { accept: true; name: string } | { accept: false }
type Request = (method: string, path: string, options?: { json: Decision }) => Promise<unknown>

const path = '/auth/invitations'

function valid(item: Invitation) {
  return typeof item?.id === 'string' && !!item.id && typeof item.workspace === 'string' &&
    (item.role === 'Member' || item.role === 'Admin') && (item.inviter === null || typeof item.inviter === 'string')
}

export function invitations(request: Request) {
  return {
    async list(): Promise<Inbox | 'expired' | null> {
      try {
        const data = await request('GET', path) as Inbox | null
        if (!Array.isArray(data?.invitations) || !data.invitations.every(valid)) return null
        return { invitations: data.invitations, name: typeof data.name === 'string' ? data.name : null }
      } catch (error) {
        const status = (error as { status?: number })?.status
        if (status === 401) return 'expired'
        return status === 404 ? { name: null, invitations: [] } : null
      }
    },
    async answer(id: string, json: Decision) {
      try {
        const data = await request('POST', path + '/' + encodeURIComponent(id), { json }) as { status?: string; workspace?: { slug?: string } } | null
        if (!json.accept && data?.status === 'declined') return { status: 'declined' } as const
        if (json.accept && data?.status === 'accepted' && slugShaped(data.workspace?.slug)) return { status: 'accepted', slug: data.workspace.slug } as const
      } catch (error) {
        const refusal = error as { status?: number; code?: string; message?: string } | null
        if (refusal?.status === 401) return { status: 'expired' } as const
        if (json.accept && refusal?.status === 503 && refusal.code === 'membership_busy') return { status: 'busy' } as const
        if (refusal?.status === 404) return { status: 'ended' } as const
        if (refusal?.code === 'invalid_name' && refusal.message) return { status: 'invalid', message: refusal.message } as const
      }
      return { status: 'failed' } as const
    },
  }
}
