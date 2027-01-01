import type { Synced } from '../../../shared/index.ts'

export const TODAY = '2027-01-13'

type Session = { signedIn: boolean; me: string; workspace: string; newAccount: boolean; alone: boolean }

type FreshInfo = { me?: string | undefined; name?: string | undefined; workspace?: string | undefined; email?: string | null | undefined; signedIn?: boolean }

type SeededKey = 'workspace' | 'people' | 'agent' | 'teams' | 'labels' | 'projects' | 'initiatives' | 'issues' | 'activity' | 'documents' | 'favorites' | 'savedViews'

type SeedState = Pick<Synced, SeededKey> & { session: Session }

type FreshState = Pick<Synced, Exclude<SeededKey, 'labels'>>

export function seed(): SeedState {
  return {
    session: { signedIn: false, me: 'mv', workspace: 'kestrelco', newAccount: false, alone: false },

    workspace: { id: 'kestrelco', name: 'Workspace', initials: 'W', slug: 'workspace', description: '' },

    people: [{ id: 'mv', name: 'Me', first: 'Me', initials: 'ME', color: '#647572', email: '', title: '', role: 'Admin', teams: [], online: false, lastSeen: '', localTime: '' }],
    agent: { id: 'legan', name: 'Legan', handle: 'legan', title: 'Agent (drafts only)', joined: 'Oct 2026', teams: [] },
    teams: [],

    labels: [
      { id: 'email', name: 'Email', color: '#43987C' },
      { id: 'audience', name: 'Audience', color: '#CD8654' },
      { id: 'invoice', name: 'Invoice', color: '#BA6666' },
      { id: 'meeting', name: 'Meeting', color: '#8A8F95' },
      { id: 'event', name: 'Event', color: '#367E91' },
      { id: 'brief', name: 'Brief', color: '#9C77C5' },
      { id: 'report', name: 'Report', color: '#7394B8' },
      { id: 'budget', name: 'Budget', color: '#96733E' },
    ],

    projects: [],
    initiatives: [],
    issues: [],
    activity: {},
    documents: [],
    favorites: [],
    savedViews: [],
  }
}

const teamKey = (name: string): string => name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'D').replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase() || 'TEA'

export function fresh(state: SeedState, { me: joined, name, workspace, email, signedIn = false }: FreshInfo): FreshState {
  const initials = (n: string): string => { const w = n.split(/\s+/).filter(Boolean); return ((w[0]?.[0] || '') + (w.length > 1 ? w[w.length - 1]![0] : '')).toUpperCase() || 'ME' }
  const lead = state.people[0]!
  const teamName = workspace?.trim() || state.workspace.name
  const key = teamKey(teamName)
  const team = key.toLowerCase()
  const me = { ...lead, ...(joined && { id: joined }), teams: joined ? [] : [team], role: 'Admin' as const, name: name || lead.name, first: name && name !== lead.name ? name.trim().split(/\s+/)[0]! : lead.first, initials: initials(name || lead.name), email: email || lead.email, ...(signedIn && { title: '', online: false, lastSeen: '', localTime: '' }) }
  return {
    workspace: { ...state.workspace, name: workspace || state.workspace.name, initials: initials(workspace || state.workspace.name), slug: (workspace || '').toLowerCase().replace(/[^a-z0-9]+/g, '') || state.workspace.slug, description: '' },
    people: [me], agent: { ...state.agent, teams: joined ? [] : [team] },
    teams: joined ? [] : [{ id: team, name: teamName, key, icon: 'teamClient', color: '#26B5CE', description: '', lead: 'mv', members: ['mv'], joined: true, pinned: true, created: signedIn ? new Date().toISOString() : 'Today' }],
    projects: [], initiatives: [], issues: [], activity: {}, documents: [], favorites: [], savedViews: [],
  }
}
