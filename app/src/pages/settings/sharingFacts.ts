import type { Computer, ComputerAudienceKind, ComputerSharing, SharingText, Team } from '../../../../shared/index.ts'
import type { AppState } from '../../lib/store.ts'

type Audience = NonNullable<ComputerSharing['audience']>
type Request = NonNullable<ComputerSharing['shareRequest']>

export const TRUST = 'Share only with people you trust with these repositories.'
export const RISKS = [
  'Their builds use this computer’s AI key and charge its account.',
  'They can send work to GitHub and open pull requests using this computer’s GitHub account.',
  'GitHub’s own checks may run their code.',
]
export const BUILDS_ONLY = 'This computer then runs builds only. For your own chats and documents, use another computer.'
export const WAITS_YES = 'Waiting for the Owner or an Admin'

export const asksAnswer = (computer: Computer): boolean => !!computer.may?.answer && !!computer.shareRequest
export const sharedStatus = (computer: Computer) => computer.pausedAt ? 'Paused' : computer.status === 'online' ? 'Online' : 'Offline'

export { detailsMine, isSharedComputer as isShared } from '../../lib/agent/computer.ts'

export const showsWhoFor = (computer: Computer): boolean => !!computer.may && !!computer.audience

const teamWords = (teamName: string | null) => teamName ? `the ${teamName} team` : 'a team you’re not on'
const toWhom = ({ kind, teamName }: Pick<Audience, 'kind' | 'teamName'>, workspace: string) => kind === 'workspace' ? `everyone in ${workspace}` : teamWords(teamName)
const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

export function whoFor(audience: Audience, workspace: string, otherName: string | null): string {
  if (audience.kind === 'person') return otherName ? `Only ${otherName}` : 'Only you'
  return upper(toWhom(audience, workspace))
}

export function listLine(audience: Audience | undefined): string | null {
  if (!audience || audience.kind === 'person') return null
  return audience.kind === 'workspace' ? 'For everyone' : `For ${teamWords(audience.teamName)}`
}

export const requestLine = (name: string, computer: string, request: Request, workspace: string): string => `${name} wants to share ${computer} with ${toWhom(request, workspace)}`

export const askedLine = (request: Request, workspace: string): string => `You asked to share this with ${toWhom(request, workspace)}.`

export const commandIn = (text: string): string | null => /(\S*legan(?: [a-z][a-z-]*)+?)(?= on |\.|$)/.exec(text)?.[1] ?? null

export function shareFix({ code, text }: SharingText, mine: boolean) {
  const command = code === 'shared_account' || code === 'shared_update' ? commandIn(text) : null
  if (!command) return { text, command }
  return {
    text: code !== 'shared_account' ? 'Update Legan on this computer first.' : mine ? 'Add an AI address with a key or a local model. Run this on the computer.' : 'The person who connected this computer needs to add an AI address with a key or a local model.',
    command,
  }
}

export function teamChoices(teams: readonly Team[], me: string, role: AppState['workspace']['role']): Team[] {
  const open = teams.filter(team => !team.archived)
  return role === 'Member' ? open.filter(team => team.lead === me || !!team.members?.includes(me)) : open
}

export function choicesFor(computer: Computer): ComputerAudienceKind[] {
  const personal = computer.audience?.kind === 'person' || !!computer.mayMakePersonal
  return personal ? ['person', 'team', 'workspace'] : ['team', 'workspace']
}

export const openLabel = (computer: Computer): string => computer.audience?.kind === 'person' ? 'Share' : 'Change'

export function sendLabel(computer: Computer, kind: ComputerAudienceKind): string {
  if (kind === 'person') return 'Use it only for me'
  if (computer.shareMode === 'request') return 'Ask to share'
  return computer.audience?.kind === 'person' ? 'Share' : 'Save'
}

export const buildsOnlyNews = (audience: Audience | undefined): boolean => audience?.kind === 'person'

export const aiWords = (sources: ComputerSharing['shareSources']): string[] =>
  [...new Set((sources ?? []).filter(source => source.ready).map(source => source.kind === 'local' ? 'Local model' : 'API key'))]

export const allowRisk = (request: Request, workspace: string): string =>
  `${request.kind === 'workspace' ? `Everyone in ${workspace}` : `People on ${teamWords(request.teamName)}`} can run builds here.`
