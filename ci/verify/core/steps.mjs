import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { REST, addressesOf, nameOf, readList } from '../../products.mjs'
import { REMOTE } from '../factory/bench.mjs'
import { ON_GITHUB, TOOLS } from '../factory/state.mjs'
import { noteProblem } from './annotate.mjs'
import { ROLES } from './roles.mjs'

export const journeysDir = join(import.meta.dirname, '..', 'journeys')

const { products: LISTED } = readList(join(import.meta.dirname, '../../..'))
export const PLACES = ['site', ...LISTED.flatMap(addressesOf).map(nameOf)]
const OPENS_LATER = LISTED.filter(product => (product.open || product.ready) && product.pages !== REST).map(product => product.key)
const AT = PLACES.join('|')

export const GRAMMAR = [
  ['sign-in [email]', 'a new account through /login: email, the code from the captured mail, and a workspace name'],
  ['sign-in builder', 'the same, for a new account that is on the server’s list of workspaces that may build'],
  ['sign-in bot', 'the same, for a new account that is on the server’s list of workspaces that have the conversation in Bot'],
  ['open <path>', 'a path on the site, such as /login or /<slug>/work, or {link}, the link that copy-link, mail-link or telegram-link kept'],
  ['tab <name>', 'work in that browser tab from now on, and open it when it is new; the tab before it goes to the background, hidden from its page; the drive starts in tab A, and every tab shares one signed-in browser'],
  ['tab <name> in another browser', 'the same for a new tab in a browser of its own, which starts signed out and shares nothing with the others'],
  ['close-tab <name>', 'close that tab, as a person does; it must not be the tab in use'],
  ['still-open', 'the page in this tab is the one the drive last opened there: it was not loaded again and the browser did not leave it'],
  [`address ${AT}`, 'on a stack with every address, use that one from now on for open, go, sign-in and the server steps: site is legan.app, and the others go by the first word of the address, such as task, office or factory; the drive starts at site'],
  ['move on|split|off', 'on a stack with two addresses, turn the move from the site to the address of the main app on, split the apps so that each has its own address and the site offers them all, or turn it off, as node ci/ops.mjs move does, while everything keeps running; a journey with this step gets such a stack'],
  ['move next on|back|off', 'on such a stack in the split, lead the address of the main app to its next address, or undo that, as node ci/ops.mjs move next does; back before on is what next ready does, and off starts again from the addresses before the switch'],
  ['move open|ready|hide <product>', 'on such a stack, serve the site as a release does whose product list has that product open, ready or neither; the server and the built app stay as they are'],
  ['sign-in-here [email]', 'sign in again to that account, or to the last signed-in one, on the login page that is open, with the code from a new mail, stay where that leads and use the address of that page from now on'],
  ['session-expires', 'the browser loses its session at the address in use, as when it ran out; nothing else that it stores changes'],
  ['kept-page held|answers', 'on a stack with two addresses, forget the copies this browser holds and hold back every answer of /kept, or let it answer again, for text that comes along late'],
  ['signed-in', 'the person is signed in with the page’s own fields: wait until the app is open, and use its account and workspace for the steps after it'],
  ['may-build', 'put the signed-in account on the server’s list of workspaces that may build and start the local server again, as Release does on the live site'],
  ['mail-later [email]', 'let the limits on sign-in mail to that address, or to the signed-in one, pass, as an hour later'],
  [`signed-out ${AT}`, 'the browser holds no session for that address, and the server refuses the last one it held there'],
  [`asks-for-sign-in ${AT}`, 'the server answers 401 to that address, when this browser asks and with the last session it held there; a dead session cookie may still be in the browser, which signed-out does not allow'],
  [`asks-first ${AT}`, 'wait until the app at the address in use has noted that its next start asks that address for text first, which it does a second after a start that found text to come along later'],
  [`unsent ${AT} has [no] <words>`, 'the unsent text that this browser stores for that address, of any account, holds the words or does not'],
  ['snapshot-unchanged', 'check that this page start got a single 304 answer for the workspace snapshot on its own stack with two addresses'],
  ['copy-number keep|same', 'keep the workspace number of the stored copy at the current address, or check that it is unchanged'],
  [`workspace-copy ${AT} has [no] <words>`, 'the same for the copy of the workspace that this browser stores for that address'],
  ['copy-link', 'copy the address of the page into {link}, as a person who sends it to someone'],
  [`mail-link <subject> at ${AT}`, 'wait until a new mail to the signed-in address has those words in its subject and links only to that address of Legan, and copy its link into {link}'],
  [`telegram-link <words> at ${AT}`, 'the same for a new bot message holding the words'],
  ['go <route>', 'a route in the workspace, such as /work or /settings/agents'],
  ['reload', 'reload the page'],
  ['width <px>', 'make the window that many pixels wide, from 280 to 2560, for the steps after it; the height stays, and shots after it are that wide'],
  ['offline', "cut the page's network: its requests fail as on a dropped connection and navigator.onLine reads false; server and wait run steps still reach the server, and the drive ends online even when a step fails"],
  ['online', "give the page its network back; server steps after it wait up to 45 seconds, because a hidden page waits up to 37 between two tries"],
  ['slow <ms>', "hold back every answer to the page by that many milliseconds, until online"],
  ['server-down', 'stop the local server, as when Legan is being updated or is down; requests through the site fail until server-up'],
  ['server-up grok on|off', 'start the local server again on the same database with Grok Build open or closed'],
  ['server-up', 'start the local server again on the same database, keeping the last grok on or grok off setting'],
  ['feature <name> on|off', 'turn a feature on or off in the signed-in account, as its settings page does, then reload'],
  ['edit-elsewhere <collection> <words> : <field> = <text>', 'change that text field of the one live record holding the words, as the same person does on another device'],
  ['clock +<n>m|h|d', "move the page's clock forward by that much from now on, then reload; the server keeps its own time"],
  ['click <role> <name>', 'click the control with that ARIA role and full accessible name; ~name matches part of it'],
  ['fill <role> <name> = <text>', 'replace the value of that field; nothing after = clears it; {bot-token} types the stand-in Telegram bot token, {email} the signed-in address, {new-email} the address of an account that does not exist yet, {new-workspace} a workspace name that nobody has yet, and {code} the code from the newest sign-in mail to it, waits until the page takes it, and never records it'],
  ['type <text>', 'type into the focused field'],
  ['press <keys>', 'press keys such as Enter, Escape, Mod+Enter'],
  ['twice <step>', 'do a click or press step twice with nothing in between, as an impatient person does'],
  ['unless-seen <text> : <step>', 'wait until the page text holds that text or the control of that click or find step is on screen; run the step only when the page does not hold the text, for a question that the page asks only sometimes'],
  ['upload <file>[, <file>] [to <label>]', 'set files on the last file input on the page, or on the file input with that aria-label'],
  ['find <role> <name>', 'wait until that control is on screen'],
  ['find-later <role> <name>', 'wait up to a minute for that control without reloading the page'],
  ['find-no <role> <name>', 'wait until no such control is on screen, and name it when one stays'],
  ['in <role> <name>: <step>', 'run a click, find, find-no, fill, value, mark, point or arrow step inside that region only, such as in complementary Agent: click button Reply'],
  ['see <text>', 'wait until the page text holds it'],
  ['see-later <text>', 'the same, with a reload every ten seconds for up to a minute, for a page that asks once for what a computer reports later'],
  ['see-within <seconds> <text>', 'the same as see, but wait up to that many seconds, from 1 to 60, for a time that the product itself promises'],
  ['see-once <text>', 'wait until the page text holds it exactly once'],
  ['see-after <earlier> = <words>', 'wait until the page text holds the words, in any letter case, after the last place where it holds the earlier text, as an answer below its question'],
  ['see-no <text>', 'wait until the page text no longer holds it; see no <text> is the same'],
  ['url <text>', 'wait until the address holds it; {site}, {task}, {factory} and so on are the addresses of the stack, and {path} is the path of {link}'],
  ['value <role> <name> = <text>', 'wait until that field holds exactly the text, which see cannot read; != waits until it does not; \\n in the text is a new line'],
  ['server [new] <collection> has [no|once] <words>', "wait until the server copy has a live record in that collection holding the words, or none, or exactly one, and print how many match and one id; new looks only at records made or changed since the drive's first page; {today} is the browser's date, such as 2026-12-18"],
  ['account-ready', 'fail with what is not on for the signed-in account: the Factory in its settings, builds, Bot or hubs'],
  ['drawn', 'wait until the main region shows content, and fail on the app\'s not-found page or on any uncaught error or console error since the page loaded'],
  ['server-refuses {link}', 'wait until the server answers 404 when this browser asks for the workspace of {link} by its id; a server step on a page of that workspace comes earlier in the drive, while the person could still read it'],
  ['invitations-open', 'this stack lets people invite others to their workspace; journeys.mjs, drive --base and a remote drive start such a stack for steps that hold this one, and stack up takes --invitations'],
  ['subagents-on', 'on this stack a chat may start sub-agents, and both computers have a stand-in Codex; journeys.mjs, drive --base and a remote drive start such a stack for steps that hold this one, and stack up takes --on subagents'],
  ['shared-on', 'on this stack workspaces may use AI addresses, the sandbox of shared computers starts on this computer, and the connected computer holds a local model for Claude Code and starts again, so it may be shared; run it after connect-computer; it sets the sandbox up first where LEGAN_CHECK_SUDO is 1; stack up takes --on addresses'],
  ['messages-now-on', 'on this stack a message that a person writes while an agent works goes to that agent at once; stacks start as for subagents-on, and stack up takes --on messages-now'],
  ['office-closed', 'on this stack Office is a closed beta, so everybody lands in Factory; stacks start as for subagents-on, and stack up takes --on office-closed'],
  ['grok-on', 'on this stack Grok Build is open and the second computer has a stand-in Grok Build; it runs only in the real sandbox of this computer, so the step fails where that does not start, and sets it up first where LEGAN_CHECK_SUDO is 1; stacks start as for subagents-on, and stack up takes --on grok'],
  ['woken', 'wait until the chat that last started sub-agents with {stand-in:team:all} or {stand-in:team:lost} had its next turn, and print the time from its call to the start of each sub-agent and from the end of the last one to the start of that turn'],
  ['every-pair-talks', 'on a stack with subagents-on and grok-on, for each AI in AGENTS of the runner: a chat of it is told two things, and then a chat of each AI, also the same one, asks it two questions and has both answers in its own answer; beside them one chat asks a question that is answered only after its call has ended, and goes on by itself with the answer; fail with the first that has not'],
  ['wait run settled', 'wait until a run made since the drive began or the last wait run settled, or one whose state changed since then, is done, failed, stopped, lost or waiting for an answer; fail when no step started one'],
  ['wait run settled <state>', 'the same, and fail when that run ended in another state; <state> is done, failed, stopped, lost or waiting_input'],
  ['agent-started with model <model> [and file <name>]', "on the local stack, read how the newest agent since the drive began was started: the --model it got and the files in its folder"],
  ['mark <role> <name> = <note>', 'for the next shot, ring that control and put the note beside it in a numbered label joined by an arrow; a note is at most 90 characters'],
  ['point <role> <name> [= <note>]', 'for the next shot, draw a mouse pointer on that control, for "the person clicks here" or "look here"; a note gets a numbered label'],
  ['arrow <role> <name> -> <role> <name> [= <note>]', 'for the next shot, draw an arrow from the first control to the second, for "this opens that" or "this moved there", with the note near its middle'],
  ['shot <name> [of <role> <name> [and <role> <name>]]', 'a screenshot at 2x and an ARIA snapshot, cropped around the named controls'],
  ['look <role> <name>', 'measure that control without touching the page: its box, gaps to its neighbours and container, alignment, font, colours by design token with contrast, radius, clipping, cover, the focus ring it already has, and the difference from a measured reference; a region also lists its children; writes NN-look-….look.txt, .look.json and a 1x .look.png, and a second look at the same control prints what changed'],
  ['film <name> [of <role> <name> [and <role> <name>]] [reduced]: <step>', 'hold every animation the step starts at time 0, sample it at 8 points to its end, and write NN-name.png (a strip of labelled frames) and NN-name.json (what animated, its timing and geometry, and what moved around it); reduced motion is off for the film, or on with reduced; the step is a click, press, fill, type, go, open or reload, or an in … : step'],
  ['moved <role> <name> = <property> [<duration> [<easing>]]', 'in the last film, an animation on or inside that control changed the property, with that duration and easing; --tokens resolve from the page, such as moved dialog Display options = opacity 160ms --ease-out'],
  ['still <role> <name>', 'in the last film, nothing on or inside that control animated or moved from script'],
  ['steady <role> <name>', "in the last film, that control's box moved at most 1px in every frame"],
  ['downloads', 'save downloads from now on into the drive folder'],
  ['see-download <ext>', 'wait until a file with that extension that was not there at the last downloads or see-download step is in the drive folder'],
  ['connect-grok-computer', 'pair with the code in Add computer and report Claude Code and Grok Build once on the local stack'],
  ['connect-computer [name]', 'read the code from the open Add computer dialog, or from the page when no dialog is open, and pair the real runner with it; on a deployed site, a throwaway runner that runner down removes'],
  ['stop-computer', 'kill the runner and its agent at once, as when a computer is lost mid-run; on a live site without connect-computer it acts on the one throwaway runner paired to the account'],
  ['start-computer', 'start that same runner again, as when the lost computer comes back'],
  ['same-computer', 'the computer from connect-computer still runs in the same process, with the same saved server address and identity, so nobody connected it again'],
  ['agent-reads', 'tell an agent that works until told, from {stand-in:until-told}, to read the messages that went to it while it works; it says “I read:” and each of them'],
  ['delete-chat', 'delete the chat on this page from another device of the signed-in person, which ends its work; the pages of Legan have no button for it'],
  ['agent-finish', 'tell an agent that works until told, from {stand-in:until-told}, to finish; in a chat it has written the first half of its answer by then'],
  ['connect-second-computer [name]', 'pair a second computer with the code in the open Add computer dialog; it has its own Claude Code sign-in, and no repository until repository add there'],
  ['second-computer stop|start|proxy-on|proxy-off|sign-in|hub-on|hub-off|lose', 'kill the second computer, start it again, lose it (kill it and its agents at once, when the server has the answer of each agent that had ended there), or run legan proxy on, legan proxy off, legan account login claude, legan hub on or legan hub off on it; hub-on also adds a stand-in provider with a made-up key; the stack needs --on hub'],
  ['hub-key-hidden', "check that the stand-in provider was asked with its made-up key, and that the key is in no log of the stack and not on the page"],
  ['hub-asked <n>', 'wait until the stand-in provider behind the hub has answered at least that many requests since the stack started, and the hub has saved their count'],
  ['agents-ran <n> here, <n> there', 'wait until the coding stand-in was started exactly that many times on the connected computer and on the second one, since the first page of this drive'],
  ['silence-over', 'let the minute be over now that the server waits for a sign of life from the second computer, after second-computer lose, so the server says it lost contact; a chat with sub-agents waits another minute by itself'],
  ['agents-working <n> here, <n> there', 'wait until exactly that many stand-ins run at this moment on the connected computer and on the second one'],
  ['jobs-started <n> here, <n> there', 'the same count for every job of the stand-in: chats, work on issues, tools and builds'],
  ['github <change>', `do to the newest pull request on the stand-in GitHub what a person or its checks would do there: ${Object.keys(ON_GITHUB).join(', ')}`],
  ['pull-requests <n> [with <words>]', 'wait until GitHub holds exactly that many pull requests, and one of them has the words in its title or text'],
  ['stand-in <tool> <mode> [there]', `change what a stand-in on the connected computer, or there on the second one, answers from now on: ${Object.entries(TOOLS).map(([tool, modes]) => `${tool} ${Object.keys(modes).join('|')}`).join(', ')}`],
  ['repository add|remove [there]', 'on the connected computer, or there on the second one, which has its own clone, let Legan build in the stock-room repository with its two checks, or stop letting it'],
  ['remote <action> [<branch>]', `change the stock-room repository's remote: ${Object.keys(REMOTE).join(', ')}`],
  ['telegram-start <name>', 'send /start with the code from the link with that name, as the Telegram user'],
  ['telegram <text>', 'send a Telegram message to the connected bot as the Telegram user'],
  ['telegram-reply <words> = <text>', 'reply in Telegram to the newest bot message holding the words'],
  ['agree in telegram', 'wait until the request made in Telegram starts a run, and answer yes when Legan asks for a yes or no first; any other question fails'],
  ['agree on page', 'the same for a request made on the page Bot, which must be open: press Do it when Legan asks first'],
  ['email <subject> = <text>', 'send a task email from the signed-in address to task@in.legan.app'],
  ['email-reply <text>', "wait until Legan sent a task email, then reply to the latest one, to its reply address and in its thread, as a person replies in their mail app"],
  ['email-forward <file>', 'forward a mail to task@in.legan.app from the signed-in address with no words of your own; the first line of the file is Subject: … and the rest is the text as the mail program writes it'],
  ['email-automatic <file>', 'send a mail to task@in.legan.app from the signed-in address with the header of an automatic answer, and fail unless the server ignores it as one; the file reads as in email-forward'],
  ['mail-sent <words>', 'wait until a mail the local stack sent to the signed-in address has the words in its subject or file names'],
  ['telegram-sent [no|once] <words>', 'wait until a message or file the bot sent on the local stack holds the words; no and once count what was sent so far and wait for nothing more, so first wait for a later message'],
  ['note <line>', 'add a line to proof.md'],
]

export const LOCAL_ONLY = ['sign-in', 'invitations-open', 'subagents-on', 'grok-on', 'shared-on', 'messages-now-on', 'office-closed', 'woken', 'every-pair-talks', 'silence-over', 'agents-working', 'move', 'sign-in-here', 'may-build', 'mail-later', 'mail-link', 'telegram-link', 'same-computer', 'agent-finish', 'agent-reads', 'delete-chat', 'asks-first', 'unsent', 'workspace-copy', 'copy-number', 'snapshot-unchanged', 'session-expires', 'kept-page', 'connect-grok-computer', 'connect-second-computer', 'second-computer', 'hub-asked', 'hub-key-hidden', 'agents-ran', 'jobs-started', 'github', 'pull-requests', 'stand-in', 'remote', 'repository', 'server-down', 'server-up', 'telegram-start', 'telegram', 'telegram-reply', 'email', 'email-forward', 'email-automatic', 'email-reply', 'mail-sent', 'telegram-sent']

const STAND_IN_SLOT = /\{stand-in:([a-z-]+(?::[a-z]+(?:,[a-z]+)*)?)\} ?/g
const ONLY = /^(?:\{(?:real|stand-in|live|local)\} )+/
const ZONES = ['Asia/Bangkok', 'America/Bogota', 'Pacific/Honolulu']
const hourIn = (timeZone, now) => Number(new Intl.DateTimeFormat('en-US', { timeZone, hour: '2-digit', hourCycle: 'h23' }).format(now))
export const daytimeZone = (now = new Date()) => ZONES.find(zone => hourIn(zone, now) >= 8 && hourIn(zone, now) < 20)

export const forAgent = (lines, real, live = false, zone = daytimeZone()) => lines
  .filter(line => (ONLY.exec(line)?.[0].match(/[a-z-]+/g) ?? []).every(mark => [real ? 'real' : 'stand-in', live ? 'live' : 'local'].includes(mark)))
  .map(line => line.replace(ONLY, '').replace(STAND_IN_SLOT, (_, marker) => (real ? '' : `[stand-in:${marker}] `)).replaceAll('{daytime-zone}', zone))

export const stepHelp = () => `Steps:\n${GRAMMAR.map(([form, what]) => `  ${form.padEnd(38)} ${what}`).join('\n')}\n\nNames match in full: click button Save does not match a button named Save version, and the failure names it.\nWhile a modal dialog is open, a control step looks in the topmost one first, and outside it only at controls nothing covers. A step that matches more than one control says how many and which it took.\nThere are no time waits. Wait for what a person would see.\nA film holds only CSS transitions, CSS animations and Web Animations. Motion driven by JavaScript runs in real time during the step; the film names it as not held, and moved fails on it rather than guess. Frames are sampled states: they prove values and geometry, not how motion feels.`

const NO_WAIT = 'there are no time waits; wait for what you expect instead: see <text>, find <role> <name>, url <text>, server [new] <collection> has <words>, or wait run settled'

export class StepError extends Error {}

const SCOPED = ['click', 'find', 'find-no', 'fill', 'value', 'mark', 'point', 'arrow']
const FILMABLE = ['click', 'press', 'fill', 'type', 'go', 'open', 'reload']
const TIME = /^(\d*\.?\d+(ms|s)|--[\w-]+)$/

function startsIn(verb, rest) {
  const found = /^(\d+) here, (\d+) there$/.exec(rest)
  if (!found) refuse(`"${verb} ${rest}" reads as ${verb} <n> here, <n> there`)
  return { here: Number(found[1]), there: Number(found[2]) }
}

const refuse = message => {
  throw new StepError(message)
}

const control = (verb, rest) => {
  const space = rest.indexOf(' ')
  const role = space < 0 ? rest : rest.slice(0, space)
  const name = space < 0 ? '' : rest.slice(space + 1).trim()
  if (!ROLES.includes(role)) refuse(`"${verb} ${rest}" names no ARIA role; write ${verb} <role> <name>, such as ${verb} button Continue`)
  if (!name || name === '~') refuse(`"${verb} ${rest}" names a role but no name; write ${verb} ${role} <name>`)
  return { role, name }
}

const valued = (verb, rest, what, { empty = false } = {}) => {
  if (empty && rest.endsWith(' =')) return [rest.slice(0, -2).trim(), '']
  const at = rest.indexOf(' = ')
  if (at < 0) refuse(`"${verb} ${rest}" has no value; separate it with " = ", such as ${verb} ${what}`)
  return [rest.slice(0, at).trim(), rest.slice(at + 3)]
}

const optionalNote = rest => {
  if (rest.endsWith(' =')) return [rest.slice(0, -2).trim(), '']
  const at = rest.indexOf(' = ')
  return at < 0 ? [rest, null] : [rest.slice(0, at).trim(), rest.slice(at + 3)]
}

const noted = (verb, rest, note) => {
  const problem = noteProblem(note)
  if (problem) refuse(`"${verb} ${rest}" ${problem}`)
  return note.trim()
}

const needs = (verb, rest, form) => {
  if (!rest) refuse(`"${verb}" needs more words: ${form}`)
  return rest
}

const shotOf = rest => {
  const of = rest.indexOf(' of ')
  const name = (of < 0 ? rest : rest.slice(0, of)).trim() || 'screen'
  const targets = of < 0 ? [] : rest.slice(of + 4).split(' and ').map(part => control('shot … of', part.trim()))
  return { name, targets }
}

const bare = verb => rest => {
  if (rest) refuse(`"${verb}" takes no words`)
  return {}
}

const oneOf = (verb, words) => rest => {
  if (!words.includes(rest)) refuse(`"${verb} ${rest}" reads as ${verb} ${words.join(' or ')}`)
  return rest
}

function moveOf(rest) {
  const [, state, app] = /^(open|ready|hide) (.+)$/.exec(rest) ?? []
  if (state) return { app: oneOf(`move ${state}`, OPENS_LATER)(app), state }
  return rest.startsWith('next ') ? { next: oneOf('move next', ['on', 'back', 'off'])(rest.slice('next '.length)) } : { to: oneOf('move', ['on', 'split', 'off'])(rest) }
}

const linkAt = verb => rest => {
  const found = new RegExp(`^(.+) at (${AT})$`).exec(rest)
  if (!found) refuse(`"${verb} ${rest}" reads as ${verb} <words> at ${AT}, such as ${verb} Sign in at task`)
  return { words: found[1], at: found[2] }
}

const storedAt = verb => rest => {
  const found = new RegExp(`^(${AT}) has (no )?(.+)$`).exec(rest)
  if (!found) refuse(`"${verb} ${rest}" reads as ${verb} ${AT} has [no] <words>, such as ${verb} site has no Oat milk`)
  return { at: found[1], absent: Boolean(found[2]), words: found[3] }
}

const LISTS = ['builder', 'bot']

const PARSERS = {
  'sign-in': rest => (LISTS.includes(rest) ? { email: null, list: rest } : { email: rest || null }),
  open: rest => {
    if (rest !== '{link}' && !rest.startsWith('/')) refuse(`"open ${rest}" needs a path that starts with /, or {link}`)
    return { path: rest }
  },
  go: rest => {
    if (!rest.startsWith('/')) refuse(`"go ${rest}" needs a route that starts with /, such as go /work`)
    return { route: rest }
  },
  tab: rest => {
    const [, name, another] = /^(.*?)( ?\bin another browser)?$/.exec(rest)
    return { name: needs('tab', name, 'tab <name>'), ...(another ? { another: true } : {}) }
  },
  'close-tab': rest => ({ name: needs('close-tab', rest, 'close-tab <name>') }),
  'still-open': bare('still-open'),
  'session-expires': bare('session-expires'),
  'kept-page': rest => ({ held: oneOf('kept-page', ['held', 'answers'])(rest) === 'held' }),
  address: rest => ({ at: oneOf('address', PLACES)(rest) }),
  move: moveOf,
  'sign-in-here': rest => ({ email: rest || null }),
  'signed-in': bare('signed-in'),
  'may-build': bare('may-build'),
  'mail-later': rest => ({ email: rest || null }),
  'signed-out': rest => ({ at: oneOf('signed-out', PLACES)(rest) }),
  'asks-for-sign-in': rest => ({ at: oneOf('asks-for-sign-in', PLACES)(rest) }),
  'asks-first': rest => ({ at: oneOf('asks-first', PLACES)(rest) }),
  unsent: storedAt('unsent'),
  'snapshot-unchanged': bare('snapshot-unchanged'),
  'copy-number': rest => ({ action: oneOf('copy-number', ['keep', 'same'])(rest) }),
  'workspace-copy': storedAt('workspace-copy'),
  'copy-link': bare('copy-link'),
  'mail-link': linkAt('mail-link'),
  'telegram-link': linkAt('telegram-link'),
  'same-computer': bare('same-computer'),
  'agent-finish': bare('agent-finish'),
  'agent-reads': bare('agent-reads'),
  'delete-chat': bare('delete-chat'),
  reload: () => ({}),
  width: rest => {
    const found = /^(\d+)(px)?$/.exec(rest)
    if (!found) refuse(`"width ${rest}" reads as width <px>, such as width 390`)
    const px = Number(found[1])
    if (px < 280 || px > 2560) refuse(`"width ${rest}": the width must be from 280 to 2560 pixels`)
    return { px }
  },
  offline: rest => {
    if (rest) refuse(`"offline" takes no words; it cuts the page's network until an online step`)
    return {}
  },
  online: rest => {
    if (rest) refuse(`"online" takes no words; it gives the page its network back`)
    return {}
  },
  slow: rest => {
    const ms = /^(\d{2,5})(ms)?$/.exec(rest)?.[1]
    if (!ms) refuse(`"slow ${rest}" reads as slow <ms>, such as slow 3000`)
    return { ms: Number(ms) }
  },
  'server-down': () => ({}),
  'server-up': rest => rest ? { grokBuild: oneOf('server-up', ['grok on', 'grok off'])(rest).split(' ')[1] } : {},
  feature: rest => {
    const found = /^([a-z][a-zA-Z]*) (on|off)$/.exec(rest)
    if (!found) refuse(`"feature ${rest}" reads as feature <name> on|off, such as feature factory on`)
    return { name: found[1], on: found[2] === 'on' }
  },
  'edit-elsewhere': rest => {
    const found = /^(\S+) (.+?) : (\w+) = (.*)$/.exec(rest)
    if (!found) refuse(`"edit-elsewhere ${rest}" reads as edit-elsewhere <collection> <words> : <field> = <text>, such as edit-elsewhere requirements REQ-1 : title = A new title`)
    return { collection: found[1], words: found[2], field: found[3], text: found[4] }
  },
  'account-ready': rest => {
    if (rest) refuse(`"account-ready" takes no words; it reads the signed-in account`)
    return {}
  },
  drawn: rest => {
    if (rest) refuse(`"drawn" takes no words; it checks the page that is open`)
    return {}
  },
  click: rest => control('click', rest),
  find: rest => control('find', rest),
  'find-later': rest => control('find-later', rest),
  'find-no': rest => control('find-no', rest),
  in: rest => {
    const colon = rest.indexOf(': ')
    if (colon < 0) refuse(`"in ${rest}" reads as in <role> <name>: <step>, such as in dialog Create team: click button Create team`)
    const scope = control('in', rest.slice(0, colon).trim())
    const { said, ...inner } = parseStep(rest.slice(colon + 2))
    if (!SCOPED.includes(inner.verb)) refuse(`"in ${rest}" scopes ${SCOPED.join(', ')} steps, not ${inner.verb}`)
    return { ...inner, scope }
  },
  fill: rest => {
    const [target, text] = valued('fill', rest, 'textbox Email address = me@example.com', { empty: true })
    return { ...control('fill', target), text }
  },
  type: rest => ({ text: needs('type', rest, 'type <text>') }),
  'unless-seen': rest => {
    const at = rest.indexOf(' : ')
    if (at < 1) refuse(`"unless-seen ${rest}" reads as unless-seen <text> : <step>, such as unless-seen Saved : click button Save anyway`)
    const inner = parseStep(rest.slice(at + 3))
    if (!['click', 'find'].includes(inner.verb)) refuse(`"unless-seen ${rest}" runs a click or a find step, not ${inner.verb}`)
    return { text: rest.slice(0, at).trim(), inner }
  },
  twice: rest => {
    const inner = parseStep(rest)
    if (!['click', 'press'].includes(inner.verb)) refuse(`"twice ${rest}" repeats a click or a press step, not ${inner.verb}`)
    return { inner }
  },
  press: rest => ({ keys: needs('press', rest, 'press <keys>') }),
  upload: rest => {
    const [, files, label = null] = /^(.+?)(?: to (.+))?$/.exec(needs('upload', rest, 'upload <file>[, <file>] [to <label>]'))
    return { files: files.split(/,\s*/), label }
  },
  see: rest => {
    const text = needs('see', rest, 'see <text>')
    return text.startsWith('no ') ? { verb: 'see-no', text: text.slice(3).trim() } : { text }
  },
  'see-later': rest => ({ text: needs('see-later', rest, 'see-later <text>') }),
  'see-within': rest => {
    const [, seconds, text] = /^(\d+) (.+)$/.exec(rest) ?? []
    if (!(seconds >= 1 && seconds <= 60)) refuse(`"see-within ${rest}" reads as see-within <seconds> <text>, such as see-within 15 Done, with 1 to 60 seconds`)
    return { seconds: Number(seconds), text }
  },
  'see-once': rest => ({ text: needs('see-once', rest, 'see-once <text>') }),
  'see-after': rest => {
    const found = /^(.+?) = (.+)$/.exec(rest)
    if (!found) refuse(`"see-after ${rest}" reads as see-after <earlier> = <words>, such as see-after Why did it stop? = stopped`)
    return { earlier: found[1], text: found[2] }
  },
  'see-no': rest => ({ text: needs('see-no', rest, 'see-no <text>') }),
  url: rest => ({ text: needs('url', rest, 'url <text>') }),
  value: rest => {
    const found = /^(.+?) (!?=)(?: (.*))?$/.exec(rest)
    if (!found) refuse(`"value ${rest}" reads as value <role> <name> = <text>, or != <text>`)
    return { ...control('value', found[1]), absent: found[2] === '!=', text: (found[3] ?? '').replaceAll('\\n', '\n') }
  },
  server: rest => {
    const found = /^(new )?(\S+) has (no |once )?(.+)$/.exec(rest)
    if (!found) refuse(`"server ${rest}" reads as server [new] <collection> has [no|once] <words>, such as server issues has Stock note`)
    return { collection: found[2], fresh: Boolean(found[1]), absent: found[3] === 'no ', ...(found[3] === 'once ' && { once: true }), words: found[4].trim() }
  },
  'server-refuses': rest => {
    if (rest !== '{link}') refuse(`"server-refuses ${rest}" reads as server-refuses {link}`)
    return {}
  },
  'invitations-open': () => ({}),
  'subagents-on': () => ({}),
  'grok-on': () => ({}),
  'messages-now-on': () => ({}),
  'office-closed': () => ({}),
  'shared-on': () => ({}),
  woken: () => ({}),
  'every-pair-talks': () => ({}),
  'silence-over': () => ({}),
  wait: rest => {
    if (rest === 'run settled') return { verb: 'wait-run' }
    const ended = /^run settled (done|failed|stopped|lost|waiting_input)$/.exec(rest)
    if (ended) return { verb: 'wait-run', state: ended[1] }
    return refuse(`"wait ${rest}": ${NO_WAIT}`)
  },
  sleep: rest => refuse(`"sleep ${rest}": ${NO_WAIT}`),
  pause: rest => refuse(`"pause ${rest}": ${NO_WAIT}`),
  mark: rest => {
    const [target, note] = valued('mark', rest, 'button Done = Connected')
    return { ...control('mark', target), note: noted('mark', rest, note) }
  },
  point: rest => {
    const [target, note] = optionalNote(rest)
    return { ...control('point', target), note: note === null ? null : noted('point', rest, note) }
  },
  arrow: rest => {
    const [ends, note] = optionalNote(rest)
    const parts = ends.split(' -> ')
    if (parts.length !== 2) refuse(`"arrow ${rest}" reads as arrow <role> <name> -> <role> <name> [= <note>], such as arrow button Add computer -> dialog Add computer = Opens this dialog`)
    return { ...control('arrow', parts[0].trim()), to: control('arrow … ->', parts[1].trim()), note: note === null ? null : noted('arrow', rest, note) }
  },
  shot: rest => shotOf(rest),
  look: rest => control('look', rest),
  film: rest => {
    const colon = rest.indexOf(': ')
    if (colon < 0) refuse(`"film ${rest}" reads as film <name> [of <role> <name>] [reduced]: <step>, such as film menu of menu Display options: click button Display options`)
    const head = rest.slice(0, colon).trim()
    const reduced = /(^| )reduced$/.test(head)
    const named = reduced ? head.replace(/(^| )reduced$/, '').trim() : head
    if (!named || named.startsWith('of ')) refuse(`"film ${rest}" needs a name before the colon, such as film menu: click button Display options`)
    const { name, targets } = shotOf(named)
    const { said, ...inner } = parseStep(rest.slice(colon + 2))
    if (!FILMABLE.includes(inner.verb)) refuse(`"film ${rest}" films a ${FILMABLE.join(', ')} step or an in … : step, not ${inner.verb}`)
    return { name, targets, reduced, inner: { ...inner, said } }
  },
  moved: rest => {
    const [target, motion] = valued('moved', rest, 'dialog Display options = opacity 160ms --ease-out')
    const found = /^(\S+)(?: (\S+))?(?: (.+))?$/.exec(motion.trim())
    if (!found) refuse(`"moved ${rest}" names no property after =, such as moved dialog Display options = opacity 160ms --ease-out`)
    if (found[2] && !TIME.test(found[2])) refuse(`"moved ${rest}": ${found[2]} is not a duration; write it as 150ms, 0.15s or a token such as --duration-base`)
    return { ...control('moved', target), property: found[1].toLowerCase(), duration: found[2] ?? null, easing: found[3]?.trim() ?? null }
  },
  still: rest => control('still', rest),
  steady: rest => control('steady', rest),
  downloads: () => ({}),
  'see-download': rest => ({ ext: needs('see-download', rest, 'see-download <ext>').replace(/^\./, '') }),
  'connect-grok-computer': bare('connect-grok-computer'),
  'connect-computer': rest => ({ name: rest || 'Verify computer' }),
  'stop-computer': () => ({}),
  'start-computer': () => ({}),
  'agent-started': rest => {
    const found = /^with model (\S+)(?: and file (.+))?$/.exec(rest)
    if (!found) refuse(`"agent-started ${rest}" reads as agent-started with model <model> [and file <name>], such as agent-started with model sonnet and file brief.md`)
    return { model: found[1], file: found[2]?.trim() ?? null }
  },
  'stand-in': rest => {
    const [tool, mode, there, ...more] = rest.split(' ')
    if (more.length || (there !== undefined && there !== 'there') || !Object.hasOwn(TOOLS, tool) || !Object.hasOwn(TOOLS[tool], mode ?? '')) refuse(`"stand-in ${rest}" reads as stand-in <tool> <mode>, such as stand-in gh signed_out`)
    return { tool, mode, ...(there && { second: true }) }
  },
  'connect-second-computer': rest => ({ name: rest || 'Second computer' }),
  'second-computer': rest => {
    if (!['stop', 'start', 'proxy-on', 'proxy-off', 'sign-in', 'hub-on', 'hub-off', 'lose'].includes(rest)) refuse(`"second-computer ${rest}" reads as second-computer stop, start, proxy-on, proxy-off, sign-in, hub-on, hub-off or lose`)
    return { action: rest }
  },
  'hub-key-hidden': () => ({}),
  'hub-asked': rest => {
    if (!/^\d+$/.test(rest)) refuse(`"hub-asked ${rest}" reads as hub-asked <n>`)
    return { n: Number(rest) }
  },
  'agents-ran': rest => startsIn('agents-ran', rest),
  'agents-working': rest => startsIn('agents-working', rest),
  'jobs-started': rest => startsIn('jobs-started', rest),
  github: rest => {
    if (!Object.hasOwn(ON_GITHUB, rest)) refuse(`"github ${rest}" reads as github <change>, one of ${Object.keys(ON_GITHUB).join(', ')}`)
    return { change: rest }
  },
  'pull-requests': rest => {
    const found = /^(\d+)(?: with (.+))?$/.exec(rest)
    if (!found) refuse(`"pull-requests ${rest}" reads as pull-requests <n> [with <words>], such as pull-requests 1 with REQ-1`)
    return { n: Number(found[1]), words: found[2] ?? null }
  },
  repository: rest => {
    const [action, there, ...more] = rest.split(' ')
    if (more.length || (there !== undefined && there !== 'there') || !['add', 'remove'].includes(action)) refuse(`"repository ${rest}" reads as repository add or repository remove, with there for the second computer`)
    return { action, ...(there && { second: true }) }
  },
  remote: rest => {
    const [action, branch = null, ...more] = rest.split(' ')
    if (more.length || !Object.hasOwn(REMOTE, action)) refuse(`"remote ${rest}" reads as remote <action> [<branch>], with ${Object.keys(REMOTE).join(', ')}`)
    return { action, branch }
  },
  'telegram-start': rest => ({ name: needs('telegram-start', rest, 'telegram-start <link name>') }),
  telegram: rest => ({ text: needs('telegram', rest, 'telegram <text>') }),
  agree: rest => ({ where: oneOf('agree', ['in telegram', 'on page'])(rest) }),
  'telegram-reply': rest => {
    const [words, text] = valued('telegram-reply', rest, 'is ready = Make it shorter')
    return { words: needs('telegram-reply', words, 'telegram-reply <words> = <text>'), text: needs('telegram-reply', text, 'telegram-reply <words> = <text>') }
  },
  'email-forward': rest => ({ file: needs('email-forward', rest, 'email-forward <file>') }),
  'email-automatic': rest => ({ file: needs('email-automatic', rest, 'email-automatic <file>') }),
  'mail-sent': rest => ({ words: needs('mail-sent', rest, 'mail-sent <words>') }),
  'telegram-sent': rest => {
    const [, count, words] = /^(?:(no|once) )?(.*)$/.exec(rest)
    return { words: needs('telegram-sent', words, 'telegram-sent [no|once] <words>'), ...(count && { times: count === 'no' ? 0 : 1 }) }
  },
  'email-reply': rest => ({ text: needs('email-reply', rest, 'email-reply <text>') }),
  email: rest => {
    const [subject, text] = valued('email', rest, 'Weekly note = Please write it')
    return { subject, text }
  },
  note: rest => ({ line: needs('note', rest, 'note <line>') }),
  clock: rest => {
    const found = /^\+(\d+)([mhd])$/.exec(needs('clock', rest, 'clock +1d'))
    if (!found) refuse(`"clock ${rest}" reads as clock +<n>m, +<n>h or +<n>d, such as clock +1d`)
    return { ms: Number(found[1]) * { m: 60_000, h: 3_600_000, d: 86_400_000 }[found[2]] }
  },
}

export function parseStep(text) {
  const said = String(text).trim().replace(/[ \t]+/g, ' ')
  const space = said.indexOf(' ')
  const verb = space < 0 ? said : said.slice(0, space)
  const rest = space < 0 ? '' : said.slice(space + 1).trim()
  const parse = Object.hasOwn(PARSERS, verb) ? PARSERS[verb] : null
  if (!parse) refuse(`unknown step "${said}"\n${stepHelp()}`)
  return { verb, ...parse(rest), said }
}

export function parseSteps(texts) {
  const steps = texts.map(t => String(t).trim()).filter(Boolean).map(parseStep)
  if (!steps.length) refuse(`name at least one step\n${stepHelp()}`)
  return steps
}

const holds = (steps, ...verbs) => steps.some(step => verbs.includes(step.verb))

const switchesFor = steps => [...['subagents', 'grok', 'messages-now'].filter(name => holds(steps, `${name}-on`)), ...(holds(steps, 'shared-on') ? ['addresses'] : []), ...(holds(steps, 'office-closed') ? ['office-closed'] : [])]

export const stackNeeds = steps => ({ twoAddresses: holds(steps, 'move', 'snapshot-unchanged'), invitations: holds(steps, 'invitations-open'), ...(switchesFor(steps).length && { switches: switchesFor(steps) }) })

export const readSteps = file => readFileSync(file, 'utf8').split('\n').map(l => l.trim()).filter(Boolean)

export const journeyNames = () => (existsSync(journeysDir) ? readdirSync(journeysDir).filter(f => f.endsWith('.steps')).map(f => f.slice(0, -6)).sort() : [])

export function stepsFile(nameOrFile) {
  if (existsSync(nameOrFile)) return nameOrFile
  const named = join(journeysDir, `${nameOrFile}.steps`)
  if (existsSync(named)) return named
  return refuse(`no steps file ${nameOrFile}, and no journey by that name; journeys: ${journeyNames().join(', ')}`)
}

const wordsOf = text => new Set(String(text).toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])

export function nearest(wanted, names, limit = 8) {
  const lower = String(wanted).replace(/^~/, '').toLowerCase().trim()
  const want = wordsOf(lower)
  const score = name => {
    const label = name.toLowerCase()
    const shared = [...want].filter(word => wordsOf(label).has(word)).length
    return shared + (lower && label.includes(lower) ? 2 : 0)
  }
  return [...new Set(names)]
    .map((name, at) => ({ name, at, score: score(name) }))
    .sort((a, b) => b.score - a.score || a.at - b.at)
    .slice(0, limit)
    .map(n => n.name)
}

export const targetOf = step => (step.role ? `${step.role} ${step.name}` : step.text ?? step.words ?? step.name ?? '')
