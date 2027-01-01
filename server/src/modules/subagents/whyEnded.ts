type Ended = { reason: string | null; resetsAt: string | null }

const SIGN_IN = 'The person has to sign in there again'
const DELETED = 'something it worked on was deleted or made private'
const NO_ACCOUNT = 'Legan couldn’t tell which account its AI uses on that computer'
const SAFE = 'Legan couldn’t keep its AI inside the folder of the work on that computer'
const HUB = 'the hub it used gave no answer'
const NOT_FOR_IT = 'its AI can’t do this work. Give it to another AI'
const UNREAD = 'Legan couldn’t read what it needed. Start the work again'

const BECAUSE: Readonly<Record<string, string>> = {
  account_signed_out: `its AI is signed out on that computer. ${SIGN_IN}`,
  agent_signed_out: `its AI is signed out on that computer. ${SIGN_IN}`,
  account_expired: `the sign-in of its AI on that computer has expired. ${SIGN_IN}`,
  account_changed: 'another account is signed in there now. The person has to connect it in Router',
  account_disconnected: 'the person disconnected its AI account in Router',
  account_unnamed: NO_ACCOUNT,
  account_unasked: NO_ACCOUNT,
  agent_missing: 'its AI agent isn’t installed on that computer',
  agent_outdated: 'its AI agent is too old on that computer. The person has to update it',
  sandbox: SAFE,
  sandbox_unavailable: SAFE,
  computer_folder: SAFE,
  conversation_too_long: 'the work is too long for its AI. Split it into smaller parts',
  conversation_gone: 'its earlier conversation is no longer on that computer. Start a new sub-agent',
  model: 'its AI doesn’t have the model it was given. Leave the model out, or name another one',
  source_refused: 'the AI address refused its key. The person has to give it a new one on that computer',
  source_unreachable: 'the service of its AI couldn’t be reached. Try again later, or give the work to another AI',
  hub_off: HUB,
  hub_refused: HUB,
  hub_left: HUB,
  hub_no_account: HUB,
  hub_account_refused: HUB,
  machine_revoked: 'its computer is no longer connected to Legan',
  machine_paused: 'its computer is paused in Router',
  runner_restarted: 'Legan restarted on its computer',
  not_held: 'its AI can’t take text from someone else yet. Give the work to another AI',
  agent_not_open: NOT_FOR_IT,
  agent_not_chosen: NOT_FOR_IT,
  work_refused: 'Legan couldn’t start it',
  issue_gone: DELETED,
  issue_private: DELETED,
  earlier_issue_gone: DELETED,
  document_gone: DELETED,
  document_private: DELETED,
  sources_not_read: UNREAD,
  material_not_read: UNREAD,
}

export const isKnownEnd = ({ reason }: Pick<Ended, 'reason'>): boolean => reason === 'plan_limit' || (reason !== null && Object.hasOwn(BECAUSE, reason))

export const because = (reason: string | null): string | null => (reason !== null && Object.hasOwn(BECAUSE, reason) ? BECAUSE[reason]! : null)

export function whyEnded({ reason, resetsAt }: Ended): string {
  if (reason === 'plan_limit') return `ended, because its AI reached its plan limit${resetsAt ? `. It can go on at ${resetsAt.slice(0, 16).replace('T', ' ')} UTC` : ''}`
  return reason !== null && Object.hasOwn(BECAUSE, reason) ? `failed, because ${BECAUSE[reason]}` : 'failed'
}

export const endLine = (ended: Ended): string => `${whyEnded(ended)}.${ended.reason === 'plan_limit' ? ' You can give the work to another AI.' : ''}`

export const GO_ON = 'Its conversation is kept, so ask it with message_chat to go on, and to check first whether its last step was done.'
export const PERSON_GOES_ON = 'Its conversation is kept, and the person can go on in it.'

const GOES_ON: Readonly<Record<string, string>> = {
  runner_restarted: GO_ON,
  plan_limit: 'This one keeps its conversation, so after the limit it can go on where it stopped.',
}

export function endInChat(ended: Ended, mayWrite = true): string {
  const goesOn = ended.reason !== null && Object.hasOwn(GOES_ON, ended.reason) && GOES_ON[ended.reason]
  return [endLine(ended), goesOn === GO_ON && !mayWrite ? PERSON_GOES_ON : goesOn].filter(Boolean).join(' ')
}
