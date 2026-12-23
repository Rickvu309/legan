import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { REMOTE } from '../factory/bench.mjs'
import { TOOLS } from '../factory/state.mjs'
import { noteProblem } from './annotate.mjs'
import { ROLES } from './roles.mjs'

export const journeysDir = join(import.meta.dirname, '..', 'journeys')

export const GRAMMAR = [
  ['sign-in [email]', 'a new account through /login: email, the code from the captured mail, and a workspace name'],
  ['open <path>', 'a path on the site, such as /login or /<slug>/workbench'],
  ['go <route>', 'a route in the workspace, such as /workbench or /settings/agents'],
  ['reload', 'reload the page'],
  ['width <px>', 'make the window that many pixels wide, from 280 to 2560, for the steps after it; the height stays, and shots after it are that wide'],
  ['offline', "cut the page's network: its requests fail as on a dropped connection and navigator.onLine reads false; server and wait run steps still reach the server, and the drive ends online even when a step fails"],
  ['online', "give the page its network back"],
  ['slow <ms>', "hold back every answer to the page by that many milliseconds, until online"],
  ['server-down', 'stop the local server, as when Legan is being updated or is down; requests through the site fail until server-up'],
  ['server-up', 'start the local server again on the same database'],
  ['feature <name> on|off', 'turn a feature on or off in the signed-in account, as its settings page does, then reload'],
  ['edit-elsewhere <collection> <words> : <field> = <text>', 'change that text field of the one live record holding the words, as the same person does on another device'],
  ['clock +<n>m|h|d', "move the page's clock forward by that much from now on, then reload; the server keeps its own time"],
  ['click <role> <name>', 'click the control with that ARIA role and full accessible name; ~name matches part of it'],
  ['fill <role> <name> = <text>', 'replace the value of that field; nothing after = clears it; {bot-token} types the stand-in Telegram bot token'],
  ['type <text>', 'type into the focused field'],
  ['press <keys>', 'press keys such as Enter, Escape, Mod+Enter'],
  ['twice <step>', 'do a click or press step twice with nothing in between, as an impatient person does'],
  ['upload <file>[, <file>] [to <label>]', 'set files on the last file input on the page, or on the file input with that aria-label'],
  ['find <role> <name>', 'wait until that control is on screen'],
  ['find-no <role> <name>', 'wait until no such control is on screen, and name it when one stays'],
  ['in <role> <name>: <step>', 'run a click, find, find-no, fill, value, mark, point or arrow step inside that region only, such as in complementary Agent: click button Reply'],
  ['see <text>', 'wait until the page text holds it'],
  ['see-no <text>', 'wait until the page text no longer holds it; see no <text> is the same'],
  ['url <text>', 'wait until the address holds it'],
  ['value <role> <name> = <text>', 'wait until that field holds exactly the text, which see cannot read; != waits until it does not'],
  ['server [new] <collection> has [no] <words>', "wait until the server copy has a live record in that collection holding the words, or none, and print how many match and one id; new looks only at records made or changed since the drive's first page; {today} is the browser's date, such as 2026-12-18"],
  ['drawn', 'wait until the main region shows content, and fail on the app\'s not-found page or on any uncaught error or console error since the page loaded'],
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
  ['connect-computer [name]', 'read the code from the open Add computer dialog and pair the real runner with it; on a deployed site, a throwaway runner that runner down removes'],
  ['stop-computer', 'kill the runner and its agent at once, as when a computer is lost mid-run; on a live site without connect-computer it acts on the one throwaway runner paired to the account'],
  ['start-computer', 'start that same runner again, as when the lost computer comes back'],
  ['connect-second-computer [name]', 'pair a second computer with the code in the open Add computer dialog; it has its own Claude Code sign-in and no repository'],
  ['second-computer stop|start|proxy-on|proxy-off|sign-in', 'kill the second computer, start it again, or run legan proxy on, legan proxy off or legan account login claude on it'],
  ['agents-ran <n> here, <n> there', 'wait until the coding stand-in was started exactly that many times on the connected computer and on the second one, since the first page of this drive'],
  ['pull-requests <n> [with <words>]', 'wait until GitHub holds exactly that many pull requests, and one of them has the words in its title or text'],
  ['stand-in <tool> <mode> [there]', `change what a stand-in on the connected computer, or there on the second one, answers from now on: ${Object.entries(TOOLS).map(([tool, modes]) => `${tool} ${Object.keys(modes).join('|')}`).join(', ')}`],
  ['repository add|remove', 'on the connected computer, let Legan build in the stock-room repository with its two checks, or stop letting it'],
  ['remote <action> [<branch>]', `change the stock-room repository's remote: ${Object.keys(REMOTE).join(', ')}`],
  ['telegram-start <name>', 'send /start with the code from the link with that name, as the Telegram user'],
  ['telegram <text>', 'send a Telegram message to the connected bot as the Telegram user'],
  ['email <subject> = <text>', 'send a task email from the signed-in address to task@in.legan.app'],
  ['email-reply <text>', "wait until Legan sent a task email, then reply to the latest one, to its reply address and in its thread, as a person replies in their mail app"],
  ['mail-sent <words>', 'wait until a mail the local stack sent to the signed-in address has the words in its subject or file names'],
  ['telegram-sent <words>', 'wait until a message or file the bot sent on the local stack holds the words'],
  ['note <line>', 'add a line to proof.md'],
]

export const LOCAL_ONLY = ['sign-in', 'connect-second-computer', 'second-computer', 'agents-ran', 'pull-requests', 'stand-in', 'remote', 'repository', 'server-down', 'server-up', 'telegram-start', 'telegram', 'email', 'email-reply', 'mail-sent', 'telegram-sent']

const STAND_IN_SLOT = /\{stand-in:([a-z-]+(?::[a-z]+(?:,[a-z]+)*)?)\} ?/g
const ONLY = /^\{(real|stand-in)\} /
export const forAgent = (lines, real) => lines
  .filter(line => !ONLY.test(line) || ONLY.exec(line)[1] === (real ? 'real' : 'stand-in'))
  .map(line => line.replace(ONLY, '').replace(STAND_IN_SLOT, (_, marker) => (real ? '' : `[stand-in:${marker}] `)))

export const stepHelp = () => `Steps:\n${GRAMMAR.map(([form, what]) => `  ${form.padEnd(38)} ${what}`).join('\n')}\n\nNames match in full: click button Save does not match a button named Save version, and the failure names it.\nWhile a modal dialog is open, a control step looks in the topmost one first, and outside it only at controls nothing covers. A step that matches more than one control says how many and which it took.\nThere are no time waits. Wait for what a person would see.\nA film holds only CSS transitions, CSS animations and Web Animations. Motion driven by JavaScript runs in real time during the step; the film names it as not held, and moved fails on it rather than guess. Frames are sampled states: they prove values and geometry, not how motion feels.`

const NO_WAIT = 'there are no time waits; wait for what you expect instead: see <text>, find <role> <name>, url <text>, server [new] <collection> has <words>, or wait run settled'

export class StepError extends Error {}

const SCOPED = ['click', 'find', 'find-no', 'fill', 'value', 'mark', 'point', 'arrow']
const FILMABLE = ['click', 'press', 'fill', 'type', 'go', 'open', 'reload']
const TIME = /^(\d*\.?\d+(ms|s)|--[\w-]+)$/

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

const PARSERS = {
  'sign-in': rest => ({ email: rest || null }),
  open: rest => {
    if (!rest.startsWith('/')) refuse(`"open ${rest}" needs a path that starts with /`)
    return { path: rest }
  },
  go: rest => {
    if (!rest.startsWith('/')) refuse(`"go ${rest}" needs a route that starts with /, such as go /workbench`)
    return { route: rest }
  },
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
  'server-up': () => ({}),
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
  drawn: rest => {
    if (rest) refuse(`"drawn" takes no words; it checks the page that is open`)
    return {}
  },
  click: rest => control('click', rest),
  find: rest => control('find', rest),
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
  'see-no': rest => ({ text: needs('see-no', rest, 'see-no <text>') }),
  url: rest => ({ text: needs('url', rest, 'url <text>') }),
  value: rest => {
    const found = /^(.+?) (!?=)(?: (.*))?$/.exec(rest)
    if (!found) refuse(`"value ${rest}" reads as value <role> <name> = <text>, or != <text>`)
    return { ...control('value', found[1]), absent: found[2] === '!=', text: found[3] ?? '' }
  },
  server: rest => {
    const found = /^(new )?(\S+) has (no )?(.+)$/.exec(rest)
    if (!found) refuse(`"server ${rest}" reads as server [new] <collection> has [no] <words>, such as server issues has Stock note`)
    return { collection: found[2], fresh: Boolean(found[1]), absent: Boolean(found[3]), words: found[4].trim() }
  },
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
    if (!['stop', 'start', 'proxy-on', 'proxy-off', 'sign-in'].includes(rest)) refuse(`"second-computer ${rest}" reads as second-computer stop, start, proxy-on, proxy-off or sign-in`)
    return { action: rest }
  },
  'agents-ran': rest => {
    const found = /^(\d+) here, (\d+) there$/.exec(rest)
    if (!found) refuse(`"agents-ran ${rest}" reads as agents-ran <n> here, <n> there`)
    return { here: Number(found[1]), there: Number(found[2]) }
  },
  'pull-requests': rest => {
    const found = /^(\d+)(?: with (.+))?$/.exec(rest)
    if (!found) refuse(`"pull-requests ${rest}" reads as pull-requests <n> [with <words>], such as pull-requests 1 with REQ-1`)
    return { n: Number(found[1]), words: found[2] ?? null }
  },
  repository: rest => {
    if (!['add', 'remove'].includes(rest)) refuse(`"repository ${rest}" reads as repository add or repository remove`)
    return { action: rest }
  },
  remote: rest => {
    const [action, branch = null, ...more] = rest.split(' ')
    if (more.length || !Object.hasOwn(REMOTE, action)) refuse(`"remote ${rest}" reads as remote <action> [<branch>], with ${Object.keys(REMOTE).join(', ')}`)
    return { action, branch }
  },
  'telegram-start': rest => ({ name: needs('telegram-start', rest, 'telegram-start <link name>') }),
  telegram: rest => ({ text: needs('telegram', rest, 'telegram <text>') }),
  'mail-sent': rest => ({ words: needs('mail-sent', rest, 'mail-sent <words>') }),
  'telegram-sent': rest => ({ words: needs('telegram-sent', rest, 'telegram-sent <words>') }),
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
