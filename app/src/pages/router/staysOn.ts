import type { Computer, HubAction, HubRequest, StaysOn, StaysOnAction, StaysOnFix, StaysOnLine, StaysOnWhy } from '../../../../shared/index.ts'
import { howItUpdates } from '../../lib/updates/updates.ts'
import { whenText } from '../../lib/when.ts'
import type { HubView } from './hubFacts.ts'
import { ASKS_THE_MAC, REASON_TEXT, isGoing, isMac } from './hubRequests.ts'

export type StaysOnId = 'sleep' | 'restart' | 'power' | 'signIn'

export type StaysOnRow = { id: StaysOnId; state: StaysOnLine['state']; label: string; says: string; lines: string[]; fix: StaysOnFix | null; action: StaysOnAction | null; going: boolean; problem: string | null; command: string | null }

export type Known = Pick<Computer, 'name' | 'os'> & Partial<Pick<Computer, 'notTaken' | 'updateCommand'>>
export type Asked = { requests: readonly HubRequest[]; pressed: HubAction | null; refused: { action: HubAction; text: string } | null }
type Words = { label: string; says: (name: string) => string; more?: string }

export const TAILSCALE_COMPUTERS = 'https://login.tailscale.com/admin/machines'

const TOPICS: Record<StaysOnId, string> = { sleep: 'Sleep', restart: 'After a restart', power: 'Power', signIn: 'Tailscale sign-in' }

const FINE: Record<StaysOnId, Words> = {
  sleep: { label: 'Never sleeps', says: name => `${name} is set to stay awake when nobody uses it.` },
  restart: { label: 'Starts after a restart', says: () => 'Also when nobody is logged in' },
  power: { label: 'On mains power', says: name => `${name} doesn’t run on a battery now.` },
  signIn: { label: TOPICS.signIn, says: () => 'Doesn’t end' },
}

const COMMANDS: Partial<Record<StaysOnFix, { command: string; says: string }>> = {
  keep_awake: { command: 'gsettings set org.gnome.settings-daemon.plugins.power sleep-inactive-ac-type nothing', says: 'It changes the desktop’s own setting for mains power, and asks for no password.' },
  mac_never_sleeps: { command: 'sudo pmset -c sleep 0', says: 'It asks for the Mac’s password, and changes the setting for mains power.' },
  stop_sleep: { command: 'sudo systemctl mask sleep.target suspend.target hibernate.target hybrid-sleep.target', says: 'It asks for the computer’s password. Afterwards nobody can put this computer to sleep.' },
  start_after_restart: { command: 'sudo loginctl enable-linger "$USER"', says: 'It asks for the computer’s password. Afterwards the hub also stays on when you sign out.' },
}

export const STAYS_ON_ACTIONS: Record<StaysOnAction, { button: string; mark: string; failed: string; says: string }> = {
  keep_awake: { button: 'Keep awake', mark: 'Changing…', failed: 'Legan couldn’t change the sleep setting. Try again.', says: '“Keep awake” changes the setting of your own desktop, so it counts while you’re signed in there. Legan doesn’t change it back when you turn off the hub.' },
  start_after_restart: { button: 'Start by itself', mark: 'Changing…', failed: 'Legan couldn’t change how the hub starts. Try again.', says: '“Start by itself” lets the hub start there without a sign-in, and also what else you run in the background. Legan doesn’t change it back when you turn off the hub.' },
}

const NOTHING_ASKED: Asked = { requests: [], pressed: null, refused: null }

const SETTLED: ReadonlySet<StaysOnWhy> = new Set(['kept_by_hub', 'own_desktop'])

const dayOf = (at: string, now: Date): string => {
  const day = whenText(at, { day: true, now })
  return /^\w+ \d/.test(day) ? `on ${day}` : day.toLowerCase()
}

const ENCRYPTED = (name: string): string => `A disk that the hub needs on ${name} is encrypted. If it asks for a passphrase when it starts, the hub waits until someone types it.`

export type StaysOnNow = StaysOn & { at?: HubView['state'] }

function wordsOf(why: StaysOnWhy | null, { signInEndsAt, at }: StaysOnNow, computer: Known, now: Date): Words {
  const { name, os } = computer
  switch (why) {
    case 'kept_by_hub': return at === 'off'
      ? { label: 'Kept awake for now', says: () => `The hub’s program runs there. Until it ends, ${ASKS_THE_MAC}` }
      : { label: 'Asked to stay awake', says: () => `While the hub is on, ${ASKS_THE_MAC}` }
    case 'own_desktop': return { label: 'Stays awake while you’re signed in', says: () => `The setting of your own desktop keeps ${name} awake while you’re signed in there. After a restart, the setting of its sign-in screen counts.` }
    case 'without_hub': return { label: 'Sleeps when idle', says: () => `Turn on the hub. While it’s on, ${ASKS_THE_MAC}` }
    case 'idle': return { label: 'Sleeps when idle', says: () => 'It goes to sleep when nobody uses it, and then no computer can use the hub.' }
    case 'on_battery': return { label: 'On battery', says: () => 'Connect it to mains power. On a battery it can go to sleep or run out.' }
    case 'login_screen': return { label: TOPICS.sleep, says: () => `You aren’t signed in to the desktop of ${name}. The settings of its sign-in screen count then, or those of the person who is signed in, and Legan can’t read them.` }
    case 'other_desktop': return { label: TOPICS.sleep, says: () => `Legan can’t read the sleep setting of the desktop on ${name}.` }
    case 'at_sign_in': return isMac(os)
      ? { label: 'Waits for you after a restart', says: () => 'After a restart, sign in to this Mac once. Tailscale and the hub start then.' }
      : { label: 'Waits for you after a restart', says: () => 'The hub starts when you sign in there, and stops when you sign out.' }
    case 'hub_off': return { label: 'Doesn’t start after a restart', says: () => 'The hub is off, so it stays off. Turn it on to see if it comes back by itself.' }
    case 'encrypted': return { label: TOPICS.restart, says: ENCRYPTED }
    case 'filevault': return { label: 'Waits for you after a restart', says: () => 'After a restart, sign in to this Mac once. FileVault keeps it locked until then.' }
    case 'automatic_login': return { label: TOPICS.restart, says: () => 'This Mac is set to sign in by itself, and the hub should start then. Legan can’t check that.' }
    case 'by_hand': return { label: 'Waits for you after a restart', says: () => 'The hub doesn’t start by itself there. After a restart, turn it on again.' }
    case 'offline': return { label: '', says: () => `${name} is offline.` }
    case 'sign_in_ends': return { label: TOPICS.signIn, says: () => `Ends ${signInEndsAt ? dayOf(signInEndsAt, now) : 'some day'}`, more: `Then no computer can reach the hub until you sign in again. On Tailscale’s page, open the menu of ${name} and turn off its key expiry.` }
    case 'sign_in_ended': return { label: TOPICS.signIn, says: () => `Ended. Sign in to Tailscale on ${name} again.` }
    case 'signed_out': return { label: TOPICS.signIn, says: () => `Signed out. Sign in to Tailscale on ${name}.` }
    case 'tailscale_off': return { label: TOPICS.signIn, says: () => `Tailscale doesn’t run on ${name} now.` }
    case 'not_reported': return { label: '', says: () => `${name} hasn’t said yet. This shows here when it does.` }
    case 'too_old': return { label: '', says: () => `Legan on ${name} is too old to say. ${howItUpdates('ask_again', computer)}` }
    default: return { label: '', says: () => `Legan can’t read this on ${name}.` }
  }
}

const LID = (os: string): string => isMac(os) ? 'Keep the lid open: a MacBook sleeps when it’s closed, also on mains power.' : 'Keep the lid open: many laptops sleep when it’s closed.'

const NOT_ASKED: ReadonlySet<StaysOnWhy | null> = new Set(['idle', 'on_battery'])

const earlierMac = ({ sleep, changes }: StaysOn, computer: Known): string | null =>
  isMac(computer.os) && !changes && NOT_ASKED.has(sleep.why) ? `Legan there is too old to ask the Mac to stay awake. ${howItUpdates('asks_the_mac', computer)}` : null

const isAction = (fix: StaysOnFix | null): fix is StaysOnAction => fix !== null && fix in STAYS_ON_ACTIONS

function sleepWords({ sleep: { why }, sleptAt }: StaysOn, words: Words, now: Date): Words {
  if (!sleptAt) return words
  const label = `Slept ${dayOf(sleptAt, now)}`
  if (why !== null && !SETTLED.has(why)) return { ...words, label }
  return { label, says: name => `${words.says(name)} This line is OK after seven days without sleep.` }
}

function rowOf(id: StaysOnId, facts: StaysOnNow, computer: Known, now: Date, { requests, pressed, refused }: Asked): StaysOnRow {
  const { state, why, fix } = facts[id]
  const plain = why === null ? FINE[id] : wordsOf(why, facts, computer, now)
  const { label, says, more = null } = id === 'sleep' ? sleepWords(facts, plain, now) : plain
  const own = id === 'sleep' && why === 'on_battery' && !facts.sleptAt ? 'Sleeps when idle' : label
  const action = isAction(fix) && facts.changes ? fix : null
  const request = action && requests.find(one => one.action === action)
  const going = action !== null && (pressed === action || isGoing(request ?? undefined))
  const failed = request?.state === 'failed' && request.reason ? REASON_TEXT[request.reason] ?? REASON_TEXT.failed : null
  const problem = !action || going ? null : refused?.action === action ? refused.text : failed?.(computer.name, action) ?? null
  const run = fix && (!action || problem) ? COMMANDS[fix] : undefined
  const lines = [
    more,
    id === 'sleep' ? earlierMac(facts, computer) : null,
    id === 'sleep' && facts.battery && facts.at !== 'offline' ? LID(computer.os) : null,
    action && STAYS_ON_ACTIONS[action].says,
    run ? `${why === 'own_desktop' ? 'To keep it awake then too' : 'To change this'}, run this in Terminal on ${computer.name}. ${run.says}` : null,
    isAction(fix) && !action ? `Legan there is too old to change it from here. ${howItUpdates('hub_buttons', computer)}` : null,
  ]
  return { id, state, label: own || TOPICS[id], says: `${state === 'unknown' ? 'Can’t tell. ' : ''}${says(computer.name)}`, lines: lines.filter(line => line !== null), fix, action, going, problem, command: run?.command ?? null }
}

export const staysOnRows = (facts: StaysOnNow, computer: Known, now = new Date(), asked: Asked = NOTHING_ASKED): StaysOnRow[] =>
  (['sleep', 'restart', 'power', 'signIn'] as const).map(id => rowOf(id, facts, computer, now, asked))

const doubt = (why: StaysOnWhy): StaysOnLine => ({ state: 'unknown', why, fix: null })
const NEEDS_OFF: ReadonlySet<StaysOnWhy | null> = new Set(['without_hub', 'hub_off'])

function asToday(facts: StaysOn): StaysOn {
  if (facts.changes) return facts
  if (facts.sleep.why === 'without_hub') return { ...facts, sleep: { state: 'no', why: 'idle', fix: 'mac_never_sleeps' } }
  return facts.sleep.why === 'kept_by_hub' ? { ...facts, sleep: doubt('too_old') } : facts
}

export function nowOf(known: StaysOn, state: HubView['state']): StaysOnNow {
  const facts = asToday(known)
  const line = (one: StaysOnLine): StaysOnLine => {
    if (state === 'offline') return one.state === 'yes' || one.why === 'on_battery' ? doubt('offline') : one
    return state === 'online' && NEEDS_OFF.has(one.why) ? doubt('not_reported') : one
  }
  return { ...facts, at: state, sleep: line(facts.sleep), restart: line(facts.restart), power: line(facts.power), signIn: line(facts.signIn) }
}

export const isComing = ({ sleep, restart, power }: StaysOn): boolean => [sleep, restart, power].some(({ why }) => why === 'not_reported')

export const mayChange = (facts: StaysOnNow): boolean => isComing(facts) || (facts.at === 'off' && facts.sleep.why === 'kept_by_hub')

export const asksSoon = (facts: StaysOnNow | null, settingUp: boolean | null): boolean => settingUp === false && !!facts && facts.at !== 'offline' && mayChange(facts)

export function askSoon(ask: () => void): () => void {
  let timer: ReturnType<typeof setTimeout>
  const next = (waited: number) => {
    const ms = waited < 60_000 ? 5000 : 30_000
    timer = setTimeout(() => {
      ask()
      next(waited + ms)
    }, ms)
  }
  next(0)
  return () => clearTimeout(timer)
}

export const withSleep = (facts: StaysOnNow, sleptAt: string | null): StaysOnNow => ({ ...facts, sleptAt, sleep: sleptAt ? { ...facts.sleep, state: 'no' } : facts.sleep })

function waitAfterRestart(why: StaysOnWhy | null, name: string, os: string): string | null {
  if (why === 'at_sign_in' || why === 'filevault') return 'After a restart it waits until you sign in there.'
  if (isMac(os)) return why === 'automatic_login' ? null : 'After a restart a Mac waits until you sign in there, unless it signs in by itself.'
  return why === 'encrypted' ? ENCRYPTED(name) : null
}

export type Before = { good: boolean | null; says: string[] }

export function beforeTheHub(facts: StaysOn | null, computer: Known, { isOnline, isTold, now }: { isOnline: boolean; isTold: boolean; now: Date }): Before {
  const { name, os } = computer
  const known = facts && (isOnline ? asToday(facts) : nowOf(facts, 'offline'))
  const [sleep, power, restart] = [known?.sleep ?? doubt('not_reported'), known?.power ?? doubt('not_reported'), known?.restart.why ?? null]
  const isAsked = sleep.why === 'without_hub' || sleep.why === 'kept_by_hub'
  const doubts = [sleep.state === 'unknown' && 'it sleeps when nobody uses it', power.state === 'unknown' && 'it runs on mains power'].filter(one => one !== false)
  const sleeps = sleep.state === 'no' && !isAsked
  const waits = waitAfterRestart(restart, name, os)
  const says = [
    !isTold && known?.sleptAt && `${name} slept ${dayOf(known.sleptAt, now)}.`,
    sleep.why === 'idle' && `It goes to sleep when nobody uses it.${sleep.fix ? ' On the hub’s page you can change that.' : ''}`,
    known && earlierMac(known, computer),
    isAsked && `While the hub is on, ${ASKS_THE_MAC}`,
    !isTold && sleep.state === 'yes' && !isAsked && (sleep.why === 'own_desktop' ? 'It’s set to stay awake while you’re signed in there.' : 'It’s set to stay awake when nobody uses it.'),
    power.state === 'no' && 'It runs on a battery now, so connect it to mains power.',
    doubts.length > 0 && `Legan can’t tell if ${doubts.join(', or if ')}.`,
    isOnline && known?.battery && LID(os),
    waits,
  ].filter(one => typeof one === 'string')
  return { good: sleeps || power.state === 'no' || !!known?.sleptAt ? false : doubts.length || waits ? null : true, says }
}
