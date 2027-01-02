import { mayShow } from '../../lib/available.ts'

export const teamPath = (state: { officeClosed?: boolean }, team: string): string =>
  mayShow(state, '/team/' + team) ? '/team/' + team : '/settings/teams/' + team
