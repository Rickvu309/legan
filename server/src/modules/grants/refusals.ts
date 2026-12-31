import { HttpError } from '../../platform/index.ts'

const REFUSED = {
  unknown_app: [400, 'Legan doesn’t know this app. Remove Legan in the app, then add it again.'],
  unknown_address: [400, 'This app asked to go back to an address it didn’t register, so Legan won’t send you there.'],
  busy: [503, 'Legan is checking too many apps right now. Try again in a minute.'],
  too_many_asks: [429, 'Too many requests to connect. Try again later.'],
  log_in_first: [429, 'Many apps are asking to connect right now. Log in to Legan first.'],
  agents_not_open: [403, 'Connecting agents to Legan isn’t open yet.'],
  agents_closed: [403, 'Connecting agents to Legan isn’t open now, so nothing was changed.'],
  workspace_missing: [409, 'Create your workspace first.'],
  workspace_gone: [409, 'You can’t connect an agent to this workspace now. Reload the page and choose again.'],
  ask_gone: [410, 'This request has expired, or someone else opened it. Go back to the app and connect again.'],
  ask_answered: [409, 'This request was already answered. If the app isn’t connected, go back to it and connect again.'],
  choice_gone: [409, 'A project or repository you chose is no longer there. Reload the page and choose again.'],
  connection_gone: [410, 'This agent isn’t connected anymore.'],
  connection_changed: [409, 'What this agent may do has changed since you opened this. Open it again, then choose.'],
} as const

export const refusal = (code: keyof typeof REFUSED): HttpError => new HttpError(REFUSED[code][0], code, REFUSED[code][1])
