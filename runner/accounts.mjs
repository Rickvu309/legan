import { spawn } from 'node:child_process'
import { createHmac } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { once } from 'node:events'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { SHARED_KEY, isKey, ownKey } from './account-keys.mjs'
import { AGENTS, WITHOUT_OWN_SETTINGS, personalSettings, quiet } from './agents.mjs'
import { Revoked, createApi } from './api.mjs'
import { ADDRESS_QUESTIONS, codexAddress, settingsStamp } from './codex-address.mjs'
import { closeCodex, codexAsker } from './codex-app.mjs'
import { keepCodexSignIn, usesSignInFile } from './codex-sign-in.mjs'
import { resolveCommand } from './launch.mjs'
import { leftEnded, untilStopped } from './left-programs.mjs'
import { GROK_MISSING, grokAgain, grokLook, grokModelUnknown, grokProgram, grokRefused, grokStamp, grokThere, grokTidied, grokVersion } from './grok-account.mjs'
import { grokAnswered, grokNamed, watchGrok } from './grok-mark.mjs'
import { codexLimits, limitOf, windowsUsed } from './limits.mjs'
import { ANYWHERE, leganHere, usage } from './command.mjs'
import { conversationGone } from './stream-json.mjs'
import { REPORT_FILE } from './files.mjs'

const READ_MS = 10_000
const STEADY_MS = 100
const ENDS_MS = 2000
const LENT_TURN_MS = 45_000
const KEY_MS = 5_000
const KEY_AGAIN_MS = 30_000
const LEFT_AGAIN_MS = 5 * 60_000
const SETTINGS_AGAIN_MS = 60_000
const UNANSWERED_AGAIN_MS = [1, 2, 5].map(minutes => minutes * 60_000)
const ADDRESS_TURN_MS = 1000
const ADDRESS_MS = 4000
const PLACE_MS = 300
const OUT = { state: 'out' }
const UNCLEAR = { state: 'unclear' }
const UNASKED = { state: 'unclear' }
export const unasked = name => ({ reason: 'account_unasked', error: `Legan couldn’t ask ${name} on this computer which account it uses, so this work did not start. Nothing else was tried. Try again.` })

const METHODS = {
  'claude.ai': { label: 'Claude account', person: true },
  chatgpt: { label: 'ChatGPT account', person: true },
  'grok.com': { label: 'grok.com account', signIn: true },
  oauth_token: { label: 'Token set on this computer' },
  api_key: { label: 'API key' },
  api_key_helper: { label: 'API key from a script' },
  third_party: { label: 'Cloud provider' },
  own_provider: { label: 'Own provider in Codex’s settings' },
  other: { label: 'Another sign-in method' },
}
const KEYS = new Set(['api_key', 'api_key_helper'])
const ACCOUNT_QUESTION = ['account/read', { refreshToken: false }]
const PLACE_QUESTION = ['config/read', { includeLayers: false }]
const CODEX_METHODS = { chatgpt: 'chatgpt', apiKey: 'api_key', amazonBedrock: 'third_party', gcp: 'third_party' }
const CODEX_WORDS = [[/bedrock/i, 'third_party'], [/chatgpt/i, 'chatgpt'], [/api key/i, 'api_key']]
const SIGN_IN = { claude: ['auth', 'login'], codex: ['login'], grok: ['login'] }
const LENT = new Set(['claude', 'codex'])

const REFUSED = {
  claude: /OAuth session expired|\blogin expired|reached its time limit|OAuth (?:access )?token (?:revoked|has expired)|Invalid API key|API Error: 401\b|authentication_error/i,
  codex: /access token could not be refreshed|session could not be refreshed automatically|refresh token (?:has expired|was revoked|was already used)|401 Unauthorized/i,
}

export const signInRefused = (agent, error) => typeof error === 'string' && (agent === 'grok' ? grokRefused(error) : !!REFUSED[agent]?.test(error))

function refusal(agent, method, computer) {
  const { name } = AGENTS[agent]
  const here = computer ? `“${computer}”` : 'this computer'
  const error = method && !METHODS[method].person && !METHODS[method].signIn
    ? `${name} on ${here} was refused: its key or token no longer works. Replace it on that computer, then try again.`
    : `Your ${name} sign-in on ${here} has expired. To sign in again, run this on that computer: ${ANYWHERE} account login ${agent}`
  return { error, reason: 'account_expired' }
}

const EMAIL = /^([\p{L}\p{N}_])[^\s@]*@([\p{L}\p{N}])[^\s@]*\.(\p{L}{2,24}|xn--[a-z0-9-]{2,20})$/u

export function maskEmail(email) {
  const parts = typeof email === 'string' ? EMAIL.exec(email.trim()) : null
  return parts ? `${parts[1]}•••@${parts[2]}•••.${parts[3].toLowerCase()}` : null
}

const planOf = value => (typeof value === 'string' && /^[a-z][a-z0-9_]{0,23}$/i.test(value) ? value.toLowerCase() : null)
const dateOf = value => (typeof value === 'string' && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null)
const parsed = text => { try { return JSON.parse(text) } catch { return null } }

const hmac = (key, value) => createHmac('sha256', key).update(value).digest('hex')

const ON_THIS_COMPUTER = /^(?:localhost|.+\.localhost|127\.\d+\.\d+\.\d+|0\.0\.0\.0|\[::1?\]|\[::ffff:7f[0-9a-f]{2}:[0-9a-f]{1,4}\])\.?$/

export function claudeAddress(settings = personalSettings(), env = process.env) {
  const set = name => {
    const value = Object.hasOwn(settings.env ?? {}, name) ? settings.env[name] : env[name]
    return typeof value === 'string' ? value.trim() : ''
  }
  const url = URL.parse(set('ANTHROPIC_BASE_URL'))
  if (!url || !/^https?:$/.test(url.protocol) || url.hostname === 'api.anthropic.com') return null
  const keys = { oauth_token: set('ANTHROPIC_AUTH_TOKEN'), api_key: set('ANTHROPIC_API_KEY'), api_key_helper: settings.apiKeyHelper }
  return { host: url.host, here: ON_THIS_COMPUTER.test(url.hostname), full: `${url.origin}${url.pathname}`.replace(/\/+$/, ''), carries: method => Boolean(keys[method]) }
}

const PARTS_OF = {
  oauth_token: /^(?:ANTHROPIC_AUTH_TOKEN|CLAUDE_CODE_OAUTH_TOKEN)$/,
  api_key: /^ANTHROPIC_API_KEY$/,
  third_party: /^(?!.*REGION)(?:AWS_|GOOGLE_|GCLOUD_|AZURE_|CLAUDE_CODE_(?:USE|SKIP)_|ANTHROPIC_(?:AWS|BEDROCK|VERTEX|FOUNDRY)_)/,
}
const plain = value => String(value ?? '').trim().replace(/^(?:true|yes|on)$/i, '1').replace(/^(?:0|false|no|off)$/i, '')

function ownSettingsDecide(method) {
  const own = personalSettings()
  if (method === 'third_party') {
    if (own.awsCredentialExport) return true
  } else if (claudeAddress(own)?.full !== claudeAddress({})?.full) return true
  return Object.entries(own.env ?? {}).some(([name, value]) => PARTS_OF[method]?.test(name) && plain(value) !== plain(process.env[name]))
}

function signedIn(home, agent, { method, email, organization, plan, expiresAt }, { key = null, address = null, sentTo, fingerprint = null } = {}) {
  const known = Object.hasOwn(METHODS, method) ? method : 'other'
  const { label, person } = METHODS[known]
  const masked = person ? maskEmail(email) : null
  const who = person && typeof email === 'string' && email.trim() && JSON.stringify([agent, email.trim().toLowerCase(), typeof organization === 'string' ? organization : null])
  const custom = !person && address?.carries(known) === true
  const place = agent === 'codex' ? sentTo : address && known !== 'third_party' ? { host: address.host, custom } : null
  const shared = custom ? !address.here && JSON.stringify({ agent, address: address.full }) : who
  return {
    state: 'in',
    account: {
      agent, method: known, plan: person ? planOf(plan) : null, label: custom ? 'Custom address' : masked ?? label,
      fingerprint: who ? hmac(ownKey(home), who) : fingerprint,
      mark: key && shared ? hmac(key, shared) : null,
      ...(place !== undefined && { address: place }),
      expiresAt: dateOf(expiresAt),
    },
  }
}

async function readClaude(command, home, key, { build, times }) {
  const { stdout } = await quiet(command, [...(build ? WITHOUT_OWN_SETTINGS : []), ...AGENTS.claude.signInCheck], home.tasks, READ_MS, times.signal)
  const status = parsed(stdout)
  if (typeof status?.loggedIn !== 'boolean') return UNCLEAR
  if (!status.loggedIn) return OUT
  return signedIn(home, 'claude', { method: status.authMethod, email: status.email, organization: status.orgId, plan: status.subscriptionType, expiresAt: status.loginExpiresAt }, { key, address: build ? claudeAddress({}) : claudeAddress() })
}

const namedGrok = (command, home, { signal, ...times }) => grokNamed({ command, scratch: home.grok, seal: value => hmac(ownKey(home), value), signal, ...times })

async function readGrok(command, home, _key, { times: { signal, grokMs } }) {
  if (!grokThere(command)) return OUT
  const { state, mark, look, stands } = await namedGrok(command, home, { signal, ...grokMs }).catch(() => ({ state: 'unclear' }))
  if (state === 'out') return OUT
  if (!grokAnswered(state)) return { ...UNCLEAR, why: state }
  const { account } = signedIn(home, 'grok', { method: state === 'key' ? 'api_key' : 'grok.com' }, { fingerprint: mark })
  return { state: 'in', account: { ...account, ...(stands && { whose: stands.team ? 'team' : stands.organisation ? 'organization' : 'unclear' }) }, look, why: state }
}

const addressIn = answers => { try { return codexAddress(answers) } catch { return undefined } }

async function readCodex(command, home, key, { learnLeft, learnPlace, times }) {
  let folder
  const ask = async (...questions) => {
    const limits = questions.length ? { needed: questions.length, besideMs: learnPlace ? PLACE_MS : ADDRESS_MS } : { turnMs: ADDRESS_TURN_MS, answerMs: ADDRESS_MS }
    const answers = await codexAsker({ ...times, ...limits, homeIs: path => { folder = path } })(command, home.tasks, ...questions, ...(learnLeft ? ADDRESS_QUESTIONS : learnPlace ? [PLACE_QUESTION] : []))
    return answers && { answers, inFile: learnPlace && usesSignInFile(answers[questions.length], folder), sentTo: learnLeft ? addressIn(answers.slice(questions.length)) : undefined }
  }
  if (process.env.CODEX_API_KEY) {
    const asked = learnLeft ? await ask() : {}
    return { ...signedIn(home, 'codex', { method: 'api_key' }, { sentTo: asked?.sentTo }), ...(!asked && { addressUnasked: true }) }
  }
  const { failed, stdout, stderr } = await untilStopped(command, times.signal, () => quiet(command, AGENTS.codex.signInCheck, home.tasks, READ_MS))
  const said = stdout + stderr
  if (failed && !/not logged in/i.test(said)) return UNCLEAR
  const asked = await ask(ACCOUNT_QUESTION, ...(learnLeft && !failed ? [['account/rateLimits/read']] : []))
  if (!asked) return UNASKED
  const { answers: [answer, limits], inFile, sentTo } = asked
  if (failed) return answer?.requiresOpenaiAuth === false ? signedIn(home, 'codex', { method: 'own_provider' }, { sentTo }) : OUT
  const { type, email, planType } = answer?.account ?? {}
  const method = Object.hasOwn(CODEX_METHODS, type ?? '') ? CODEX_METHODS[type] : CODEX_WORDS.find(([word]) => word.test(said))?.[1]
  if (!answer && !method) return UNCLEAR
  return { ...signedIn(home, 'codex', { method, email, plan: planType }, { key, sentTo }), ...(!answer && { methodOnly: true }), ...(answer && inFile && { inFile }), ...(answer && learnLeft && limits && { limits: codexLimits(limits) }) }
}

export const addressStamp = agent => (agent === 'codex' ? settingsStamp() : undefined)

export async function addressNow(agent, { command, home, signal } = {}) {
  if (agent !== 'codex' || !command) return undefined
  try {
    mkdirSync(home.tasks, { recursive: true })
    return codexAddress(await codexAsker({ turnMs: LENT_TURN_MS, signal })(command, home.tasks, ...ADDRESS_QUESTIONS) ?? [])
  } catch {
    return undefined
  }
}

const READERS = { claude: readClaude, codex: readCodex, grok: readGrok }

export async function readAccount(agent, { command, home, key = null, build = false, learnLeft = false, learnPlace = false, ...times }) {
  mkdirSync(home.tasks, { recursive: true })
  return command && READERS[agent] ? READERS[agent](command, home, key, { build, learnLeft, learnPlace, times }) : OUT
}

const names = ({ state, account }) => state === 'out' || (state === 'in' && (!METHODS[account.method].person || account.fingerprint !== null))

const bare = ({ state, account, why }) => state === 'in' && account.agent === 'grok' && account.method === 'grok.com' && !account.fingerprint && !Object.hasOwn(GROK_REFUSED, why)

async function readTwice(agent, where) {
  const first = await readAccount(agent, where)
  if ((names(first) && !bare(first)) || first === UNASKED || where.signal?.aborted) return first
  const second = await readAccount(agent, { ...where, turnMs: READ_MS })
  if (second.state === 'unclear') return bare(first) ? second : first
  return bare(second) && !bare(first) ? first : second
}

export async function readLimits(agent, { command, home, signal }) {
  if (agent !== 'codex' || !command || process.env.CODEX_API_KEY) return null
  mkdirSync(home.tasks, { recursive: true })
  const [answer] = await codexAsker({ signal })(command, home.tasks, ['account/rateLimits/read']) ?? []
  return answer && codexLimits(answer)
}

export const limitNow = (agent, where) => readLimits(agent, where).then(limitOf, () => null)

const markFile = home => join(home.home, 'accounts.signed-in')
const stateFile = home => join(home.home, 'accounts.json')
const sharedKeyFile = home => join(home.home, SHARED_KEY)

export function markSignedIn(home) {
  home.ensure()
  writeFileSync(markFile(home), `${new Date().toISOString()}\n`, { mode: 0o600 })
}

function markedAt(home) {
  try { return statSync(markFile(home)).mtimeMs } catch { return 0 }
}

function readKept(home) {
  try { return JSON.parse(readFileSync(stateFile(home), 'utf8')) ?? {} } catch { return {} }
}

function writePrivate(home, file, value) {
  home.ensure()
  const temp = `${file}.${process.pid}.tmp`
  writeFileSync(temp, `${JSON.stringify(value)}\n`, { mode: 0o600 })
  renameSync(temp, file)
}

export function savedSharedKey(home) {
  try {
    const { machineId, key } = JSON.parse(readFileSync(sharedKeyFile(home), 'utf8'))
    return isKey(key) && machineId === home.readConfig()?.machineId ? key : null
  } catch {
    return null
  }
}

const renewed = (before, after) => after !== null && Date.parse(after) > Date.parse(before ?? 0)
const sameAddress = (a, b) => a === undefined || b === undefined || a?.host === b?.host
const sameSignIn = (a, b) => a.method === b.method && a.fingerprint === b.fingerprint && sameAddress(a.address, b.address) && !renewed(a.expiresAt, b.expiresAt)
const unaddressed = ({ address: _address, ...account }) => account
const seenAt = (kept, { agent, address }) => (agent === 'codex' ? { ...unaddressed(kept), ...(address !== undefined && { address }) } : kept)

const stillKnown = (kept, marked) => !kept?.cleared && !kept?.forgot && (kept?.named ?? 0) === marked

export function follow(kept, seen, marked) {
  if (seen === UNASKED) return kept
  if (seen.state === 'unclear') return kept?.account ? { ...kept, account: seenAt(kept.account, { agent: kept.account.agent }) } : kept
  const refused = kept?.refusedAt && Date.parse(kept.refusedAt) >= marked
  if (seen.state === 'out') return refused ? { ...kept, cleared: true } : { forgot: true }
  const known = seen.methodOnly && stillKnown(kept, marked) && kept?.account?.method === seen.account.method
  const account = known ? seenAt(kept.account, seen.account) : seen.account
  const named = names(seen) ? marked : kept?.named
  const forgot = (kept?.cleared || kept?.forgot) && !names(seen)
  const stays = refused && !kept.cleared && sameSignIn(kept.account, account)
  return { ...(stays ? { account: seenAt(kept.account, account), refusedAt: kept.refusedAt } : { account }), ...(named && { named }), ...(forgot && { forgot }) }
}

const pastDate = ({ expiresAt }) => expiresAt !== null && Date.parse(expiresAt) <= Date.now()
function shown(kept) {
  if (!kept?.account) return null
  const refused = !!kept.refusedAt && !pastDate(kept.account)
  return { ...kept.account, ...(refused && { expiresAt: kept.refusedAt }), refused }
}

export async function signedInNow(agent, { command, home, signal, own = false }) {
  if (!LENT.has(agent) && !own) return null
  const seen = await readTwice(agent, { command, home, signal, turnMs: LENT_TURN_MS, endMs: READ_MS })
  if (seen.state !== 'in') return seen.state === 'out' ? null : { unasked: true }
  if (agent === 'grok' && !seen.account.fingerprint) return null
  const { expiresAt } = shown(follow(readKept(home)[agent], seen, markedAt(home)))
  return { method: seen.account.method, fingerprint: seen.account.fingerprint, expiresAt }
}

const agree = (sent, seen) => !sent || !seen || sent === seen

function signInDiffers(sent, seen) {
  if (sent.method !== seen.method || !agree(sent.fingerprint, seen.fingerprint) || !agree(sent.mark, seen.mark)) return true
  return sent.address !== undefined && sent.address !== (seen.address?.custom ? seen.address.host : null)
}

const signedOut = agent => ({ reason: 'account_signed_out', error: `${AGENTS[agent].name} is signed out on this computer, so this work did not start. To sign in again, run this there: ${ANYWHERE} account login ${agent}` })
const signedInElse = agent => ({ reason: 'account_changed', error: `${AGENTS[agent].name} on this computer is signed in another way than the account this work was sent to, so it did not start. Nothing else was tried. Sign in there as before, or connect the new sign-in in Legan (Router), then try again.` })
const GROK_UNNAMED = 'Legan can’t tell which account Grok Build uses on this computer, so this work didn’t start.'
const GROK_REFUSED = {
  team: 'Grok Build on this computer is signed in as a team or an organization. Legan doesn’t support that yet, so this work didn’t start. Sign in with your own account, or choose another agent.',
  unsaid: 'Legan can’t tell if Grok Build on this computer is signed in with your own account, or as a team or an organization, so this work didn’t start. Sign in again with your own account, or choose another agent.',
  rules: 'A company’s rules apply to Grok Build with this account. Legan can’t follow them yet, so this work didn’t start. Choose another agent.',
}
const GROK_NEXT = {
  busy: 'Another check of its sign-in is still running. Try again in a few minutes.',
  silent: 'Check this computer’s connection to the internet, then try again. If it stays like this, xAI or your company may have switched off the answer Legan needs.',
  outdated: 'This version of Grok Build is too old. Update it on this computer, then try again.',
  elsewhere: `Its sign-in isn’t in the usual place. Sign in again on this computer: ${ANYWHERE} account login grok`,
}
export const grokUnnamed = why => ({ reason: 'account_unnamed', error: GROK_REFUSED[why] ?? `${GROK_UNNAMED} ${GROK_NEXT[why] ?? 'Try again in a few minutes.'}` })
const grokKeyHere = () => !!(process.env.XAI_API_KEY || process.env.GROK_CODE_XAI_API_KEY)
const GROK_KEY = 'Legan uses Grok Build with a grok.com account, not with an API key yet'
const GROK_UNCHECKED = { reason: 'account_unnamed', error: 'Legan couldn’t check whether Grok Build still uses the same account on this computer, so this work ended. Check the sign-in there, then try again.' }
const GROK_KEPT = 'Grok Build finished, but Legan couldn’t check whether it still uses the same account, so'
export function grokHeld(found, files, document) {
  if (found !== GROK_UNCHECKED || !files.length) return found
  const ending = document && files.includes(REPORT_FILE) && `the document wasn’t ${document}. The finished text stays on the computer it ran on until you try again. Check the sign-in there first.`
  return { ...found, error: `${GROK_KEPT} ${ending || 'its files weren’t sent to Legan. They are still on the computer it ran on. Check the sign-in there, then try again.'}` }
}
export const grokChanged = ({ mark, state }) => state === 'unanswered' ? GROK_UNCHECKED : mark || state === 'team'
  ? { reason: 'account_changed', error: 'The Grok Build account on this computer changed while Legan worked, so this work ended. In Legan, open Router and choose the account you want, then start the work again.' }
  : { reason: 'account_unnamed', error: 'Grok Build no longer says which account it uses on this computer, so this work ended. Check the sign-in there, then try again.' }

export function grokSignInProblem(sent, seen) {
  if (seen.state === 'out') return grokKeyHere() ? { reason: 'account_signed_out', error: `${GROK_KEY}, so this work did not start. To sign in, run this on that computer: ${ANYWHERE} account login grok` } : signedOut('grok')
  if (sent?.method === 'api_key') return { reason: 'account_unnamed', error: `${GROK_KEY}, so this work did not start.` }
  if (seen.state !== 'in' || !sent?.fingerprint) return grokUnnamed(seen.why)
  if (sent.method !== 'grok.com' || seen.account.method !== 'grok.com') return signedInElse('grok')
  if (!seen.account.fingerprint) return grokUnnamed(seen.why)
  return seen.account.fingerprint === sent.fingerprint ? null : signedInElse('grok')
}

export async function buildSignInProblem({ command, home, sent }) {
  const wanted = async () => {
    if (sent?.method) return sent
    const { account } = await readAccount('claude', { command, home })
    return account && { method: account.method, fingerprint: account.fingerprint }
  }
  const [asked, seen] = await Promise.all([wanted(), readAccount('claude', { command, home, build: true })])
  const refused = (as, fix) => ({ reason: 'agent_signed_out', error: `Claude Code isn't signed in for builds on this computer${as}. A build doesn't load your own Claude Code settings, so a key, a sign-in script or a model address that is only there doesn't count. ${fix}` })
  if (seen.state === 'out') return refused('', `To sign in, run this on that computer: ${ANYWHERE} account login claude`)
  if (!ownSettingsDecide(asked?.method) && !(asked && seen.state === 'in' && signInDiffers(asked, seen.account))) return null
  return refused(' as the account this work was sent to', 'Set the same names in the environment that starts the Legan runner, or take them out of those settings and connect the sign-in that is left in Legan (Router).')
}

export function keyDiffers(agent, method, line) {
  if (agent !== 'claude' || !method || method === 'other' || !line.includes('"apiKeySource"')) return null
  const said = parsed(line)
  if (said?.type !== 'system' || said.subtype !== 'init' || typeof said.apiKeySource !== 'string') return null
  const byKey = said.apiKeySource !== 'none'
  if (byKey === KEYS.has(method)) return null
  return { reason: 'account_changed', error: byKey
    ? 'Claude Code started with an API key instead of the sign-in this work was sent to, so Legan stopped it. Nothing else was tried. Remove the key from this computer, or connect it in Legan (Router), then try again.'
    : 'Claude Code started without the API key this work was sent to, so Legan stopped it. Nothing else was tried. Set the key again on this computer, then try again.' }
}

const ANSWERS = new Set(['assistant', 'stream_event', 'result'])

export function keyCheck({ agent, signIn, source, hub, resumeSessionId }) {
  if (!source && !hub) return line => keyDiffers(agent, signIn?.method, line)
  if (agent !== 'claude') return () => null
  const wrong = { reason: 'account_changed', error: `Claude Code didn’t start with the key of ${hub ? `the hub on ${hub.name}` : 'the AI address this work was sent to'}, so Legan stopped it. Nothing else was tried. Look for another key or sign-in in the Claude Code settings of this computer and remove it, then try again.` }
  const unnamed = { error: 'Claude Code reported an error before it named the key it uses, so Legan stopped it. Nothing else was tried. Try again. If it happens again, run “claude” in a terminal on this computer to see what is wrong.' }
  let named = false
  return line => {
    if (named && !line.includes('"init"')) return null
    const said = parsed(line)
    if (said?.type === 'system' && said.subtype === 'init') {
      named = said.apiKeySource === 'apiKeyHelper'
      return named ? null : wrong
    }
    if (named || !ANSWERS.has(said?.type)) return null
    if (said.type !== 'result' || said.is_error !== true) return wrong
    return conversationGone(resumeSessionId, line) ? null : unnamed
  }
}

export function watchAccounts({ commands, home, me = async () => ({}), log = () => {}, onChange = () => {}, onKey = () => {}, open = () => true, shut = async () => null, clock = Date.now, ticks = () => performance.now(), grokMs = {}, versionOf = () => null }) {
  try { ownKey(home) } catch {}
  let key = savedSharedKey(home)
  let askedKey = -Infinity
  let kept = Object.fromEntries(Object.entries(readKept(home)).filter(([agent, k]) => Object.hasOwn(SIGN_IN, agent) && (k?.account ? Object.hasOwn(METHODS, k.account.method ?? '') : k?.forgot === true)))
  if (!key) kept = Object.fromEntries(Object.entries(kept).map(([agent, k]) => [agent, k.account ? { ...k, account: { ...k.account, mark: null } } : k]))
  if (kept.codex?.account) kept.codex = { ...kept.codex, account: unaddressed(kept.codex.account) }
  let marked = markedAt(home)
  const checks = new Map(Object.entries(AGENTS).filter(([, { signInNow }]) => signInNow).map(([agent]) => [agent, keepCodexSignIn({ clock, ticks })]))
  const signInNowOf = agent => AGENTS[agent].signInNow({ command: commands[agent], version: versionOf(agent), about: [key, markedAt(home)] })
  let checking = null
  let doubted = false
  let settings = settingsStamp()
  let settingsAt = -Infinity
  let settled = false
  const left = {}
  const unsure = new Set()
  const watches = new Set()
  const certain = async (some, signal, waitsFor = 'doubts') => {
    const waits = () => !signal?.aborted && [...some].some(watch => watch[waitsFor]())
    while (waits()) await sleep(STEADY_MS, null, { signal }).catch(() => {})
  }
  const tidied = grokTidied(home.grok)
  let looked = grokLook()
  let healthy = null
  let unanswered = 0
  let againAt = null
  const missed = ({ state, why }) => state === 'unclear' && why !== 'outdated'
  const saysNamed = () => !!kept.grok?.account?.fingerprint && stillKnown(kept.grok, marked)
  function heed(agent, seen) {
    if (agent === 'grok' && !missed(seen)) [unanswered, againAt] = [0, null]
    if (agent === 'grok' && seen.why === 'busy' && unanswered < 2 && !unsure.has(agent) && saysNamed()) return
    if (seen.state === 'unclear') unsure.add(agent)
    else unsure.delete(agent)
  }
  const again = () => againAt !== null && ticks() >= againAt
  const unchecked = agent => agent === 'grok' && unsure.has(agent)

  const report = (told = () => true) => {
    const list = Object.keys(SIGN_IN).filter(agent => !unchecked(agent)).map(agent => shown(kept[agent])).filter(Boolean).filter(told)
    return settled || list.length ? list : null
  }

  const said = () => JSON.stringify([report(), unchecked('grok')])

  function keep(changes, before = said()) {
    const was = JSON.stringify(kept)
    kept = { ...kept, ...changes }
    if (JSON.stringify(kept) !== was) writePrivate(home, stateFile(home), kept)
    if (said() !== before) onChange()
  }

  function used(agent, reading) {
    const { method, fingerprint, address } = kept[agent]?.account ?? {}
    if (!fingerprint || !METHODS[method]?.person || address?.custom) return
    const now = clock()
    const before = left[agent]?.fingerprint === fingerprint ? left[agent].windows : {}
    const news = windowsUsed(reading).map(said => ({ ...said, ...(said.used === 100 && { reached: !!said.reached }) })).filter(({ window, ...said }) => {
      const { at, ...was } = before[window] ?? {}
      return at === undefined || now - at >= LEFT_AGAIN_MS || was.used !== said.used || was.resetsAt !== said.resetsAt || was.reached !== said.reached
    })
    if (!news.length) return
    left[agent] = { fingerprint, windows: { ...before, ...Object.fromEntries(news.map(({ window, ...said }) => [window, { ...said, at: now }])) } }
    onChange()
  }

  function hears(agent) {
    const began = kept[agent]?.account?.fingerprint
    return reading => { if (kept[agent]?.account?.fingerprint === began) used(agent, reading) }
  }

  async function learnKey() {
    if (key) return
    askedKey = ticks()
    const answer = await me({ timeout: KEY_MS }).catch(() => null)
    if (!isKey(answer?.accountsKey)) {
      if (answer) askedKey = Infinity
      return
    }
    key = answer.accountsKey
    writePrivate(home, sharedKeyFile(home), { machineId: home.readConfig()?.machineId, key })
    onKey()
  }

  async function checkAll(only) {
    await learnKey()
    if (!only) {
      if (doubted || markedAt(home) !== marked) grokAgain()
      marked = markedAt(home)
      doubted = false
      const stamp = settingsStamp()
      if (stamp !== settings) settingsAt = ticks()
      settings = stamp
    }
    const began = kept
    const read = agents => Promise.all(agents.map(async agent => [agent, await (agent === 'grok' || began[agent]?.account?.fingerprint ? readTwice : readAccount)(agent, { command: commands[agent], home, key, learnLeft: true, grokMs })]))
    const take = found => takeFound(found, began)
    const asked = Object.keys(SIGN_IN).filter(agent => only ? agent === only : open(agent))
    await Promise.all([read(asked.filter(agent => agent !== 'grok')).then(take), asked.includes('grok') && readGrokNow(read).then(take)])
  }

  let looking = null
  const readGrokNow = read => looking ??= lookAtGrok(read).finally(() => { looking = null })

  async function lookAtGrok(read) {
    const planned = againAt
    againAt = null
    await tidied
    if (await shut('grok')) {
      looked = grokLook()
      healthy = null
      heed('grok', UNCLEAR)
      return []
    }
    const now = commands.grok ? grokStamp(commands.grok) : null
    if (now && healthy?.now === now) return healthy.found
    const found = await read(['grok'])
    const [[, seen]] = found
    const { state, look, account } = seen
    looked = look ?? grokLook()
    healthy = state === 'in' && account.fingerprint ? { now: grokStamp(commands.grok), found } : null
    if (missed(seen)) againAt = planned > ticks() ? planned : unanswered < UNANSWERED_AGAIN_MS.length ? ticks() + UNANSWERED_AGAIN_MS[unanswered++] : null
    return found
  }

  function takeFound(found, began) {
    const before = said()
    for (const [agent, seen] of found) {
      checks.get(agent)?.forget()
      heed(agent, seen)
    }
    if (found.some(([, seen]) => seen.addressUnasked)) [settings, settingsAt] = [null, ticks()]
    keep(Object.fromEntries(found.filter(([agent]) => kept[agent] === began[agent]).map(([agent, seen]) => [agent, follow(began[agent], seen, marked) ?? undefined])), before)
    for (const [agent, { account, limits }] of found) if (limits && account.fingerprint === kept[agent]?.account?.fingerprint) used(agent, limits)
  }

  const saysProblem = error => log(`Couldn't check the accounts on this computer: ${error.message}`)

  function check() {
    checking ??= checkAll().catch(saysProblem).finally(() => {
      checking = null
      const first = !settled
      settled = true
      if (first) onChange()
    })
    return checking
  }

  async function checkOne(agent) {
    await checking
    await checkAll(agent).catch(saysProblem)
  }

  return {
    report,
    unchecked,
    hears,
    left: () => Object.entries(left).flatMap(([agent, { fingerprint, windows }]) =>
      kept[agent]?.account?.fingerprint === fingerprint ? Object.entries(windows).map(([window, said]) => ({ agent, window, ...said })) : []),
    check,
    checkOne,
    async before(agent, sent, signal, more) {
      let kept = null
      const problem = await this.problem(agent, sent, signal, { ...more, hold: found => { kept = found } })
      return problem ? { problem } : { kept }
    },
    during(agent, held, onChanged) {
      if (agent !== 'grok' || !held) return { stop() {}, hold() {}, same: () => true, doubts: () => false }
      const { lookMs, laterMs, giveUpMs, heldMs } = grokMs
      const watch = watchGrok({ kept: held, named: signal => namedGrok(commands.grok, home, { signal, working: true, ...grokMs }), onChanged: found => { doubted = true; onChanged(grokChanged(found)) }, lookMs, laterMs, giveUpMs, heldMs })
      watches.add(watch)
      return { ...watch, stop() { watch.stop(); watches.delete(watch) }, certain: signal => certain([watch], signal) }
    },
    steady: async (agent, signal) => { if (agent === 'grok') await certain(watches, signal, 'delays') },
    async problem(agent, sent, signal, { address = false, hold } = {}) {
      if (!sent && (agent !== 'grok' || address)) return null
      const closed = await shut(agent)
      if (closed) return { reason: closed.reason, error: closed.error }
      if (agent === 'grok' && !grokThere(commands.grok)) return GROK_MISSING
      await untilStopped(commands[agent], signal, () => leftEnded(commands[agent]))
      const check = address ? undefined : checks.get(agent)
      const place = check ? signInNowOf(agent) : null
      const known = check?.known(place)
      if (known && !signInDiffers(sent, known.account)) return null
      const began = check?.begin()
      const seen = await readTwice(agent, { command: commands[agent], home, key, signal, grokMs, learnPlace: !!place, endMs: READ_MS })
      if (place) check.keep(seen, began, place)
      const before = said()
      heed(agent, seen)
      if (said() !== before) onChange()
      if (agent === 'grok') {
        const problem = grokSignInProblem(sent, seen)
        doubted ||= !!problem
        if (!problem) hold?.({ look: seen.look, mark: seen.account.fingerprint })
        return problem
      }
      const { name } = AGENTS[agent]
      if (seen === UNASKED) {
        doubted = true
        return unasked(name)
      }
      const unnamed = !names(seen) && (seen.state === 'unclear' || sent.fingerprint)
      const other = seen.state === 'in' && signInDiffers(sent, seen.account)
      if (unnamed && !other) {
        if (!stillKnown(kept[agent], markedAt(home))) {
          doubted = true
          return { reason: 'account_unnamed', error: `${name} on this computer didn’t say which account it uses since the last sign-in there, so this work did not start. Nothing else was tried. Try again, or see what Legan finds there: ${ANYWHERE} account list` }
        }
        if (!kept[agent] || !signInDiffers(sent, kept[agent].account)) return null
      } else if (seen.state === 'in' && !other) return null
      doubted = true
      return seen.state === 'out' ? signedOut(agent) : signedInElse(agent)
    },
    due: () => markedAt(home) !== marked || (open('grok') && (grokLook() !== looked || again())) || doubted || (!key && ticks() - askedKey > KEY_AGAIN_MS) || (ticks() - settingsAt >= SETTINGS_AGAIN_MS && settingsStamp() !== settings),
    lookAnew: agent => checks.get(agent)?.forget(),
    ended(agent, error) {
      const now = kept[agent]
      if (error !== null) checks.get(agent)?.forget()
      if (error === null) {
        const { refusedAt, ...accepted } = now ?? {}
        if (refusedAt && !now.cleared) keep({ [agent]: accepted })
        return null
      }
      if (agent === 'grok' && (unsure.has(agent) || unanswered > 0) && grokModelUnknown(error)) return { reason: 'account_unasked', error: 'xAI didn’t confirm the Grok Build sign-in on this computer, so this work did not start. Nothing else was tried. Try again in a few minutes.' }
      if (!signInRefused(agent, error)) return null
      if (now?.account && !now.refusedAt) {
        log(`${AGENTS[agent].name} was refused: its sign-in on this computer no longer works.`)
        doubted = true
        keep({ [agent]: { ...now, refusedAt: new Date().toISOString() } })
      }
      return refusal(agent, now?.account?.method, home.readConfig()?.name)
    },
  }
}

const USAGE = `Usage:
  legan account list                    the sign-ins of Claude Code, Codex and Grok Build on this computer
  legan account login claude|codex|grok sign in with the official command, then check it
  legan account disconnect claude|codex|grok
                                        stop Legan from using it; the sign-in stays`

const WORDS = {
  ready: 'Connected to Legan.',
  unknown: 'Connected to Legan. The runner has not checked in lately.',
  signed_out: 'Connected to Legan, but signed out here.',
  expired: 'Connected to Legan, but the sign-in has expired.',
  changed: 'A different sign-in than the one connected. Connect it again in Legan (Router).',
  disconnected: 'Not connected to Legan. Connect it in Legan (Router).',
}

const planName = plan => (plan ? `, ${plan} plan` : '')
const describe = account => `${account.label}${planName(account.plan)}`

export async function account(home, [action, agent, ...options], { commands, print, wallProblem }) {
  const known = Object.hasOwn(SIGN_IN, agent ?? '')
  if (action === 'list' && !agent) return list(home, commands, print, wallProblem)
  const shut = action === 'login' && known && await shutOut(agent, wallProblem)
  if (shut) {
    print(shut.error)
    return 1
  }
  if (action === 'login' && known) return login(home, agent, options, commands, print)
  if (action === 'disconnect' && known && !options.length) return disconnect(home, agent, print)
  print(usage(USAGE))
  return 64
}

async function look(home, agent, command) {
  const seen = await readAccount(agent, { command, home })
  return { seen, account: seen.state === 'in' ? shown(follow(readKept(home)[agent], seen, markedAt(home))) : null }
}

const shutOut = async (agent, wallProblem = AGENTS[agent].wall) => AGENTS[agent].wall ? wallProblem() : null

async function list(home, commands, print, wallProblem) {
  const config = home.readConfig()
  let connected = null
  if (config?.token) {
    try {
      connected = (await createApi(config).accounts()).accounts
    } catch (error) {
      print(error instanceof Revoked ? 'Legan no longer accepts this computer, so nothing here is connected.' : `Couldn't ask Legan what is connected: ${error.message}`)
    }
  }
  for (const agent of Object.keys(SIGN_IN)) {
    const { name } = AGENTS[agent]
    if (agent === 'grok' && !(commands.grok && await grokVersion(commands.grok, home.grok))) continue
    const shut = await shutOut(agent, wallProblem)
    if (shut) {
      print(`${name}: ${shut.error}`)
      continue
    }
    const began = performance.now()
    const { seen, account } = await look(home, agent, commands[agent])
    const silent = !names(seen) && performance.now() - began >= READ_MS
    if (silent) await closeCodex(commands[agent], ENDS_MS)
    const row = connected?.find(a => a.agent === agent)
    if (silent) print(`${name}: didn't answer within ${READ_MS / 1000} seconds, so Legan couldn't check which account it uses.`)
    else if (seen.state === 'unclear') print(`${name}: couldn't check the sign-in.`)
    else if (!account) print(`${name}: not signed in. To sign in, run: ${leganHere()} account login ${agent}`)
    else if (pastDate(account)) print(`${name}: ${describe(account)}. The sign-in has expired. To sign in again, run: ${leganHere()} account login ${agent}`)
    else print(`${name}: ${describe(account)}. ${connected ? (Object.hasOwn(WORDS, row?.state ?? '') ? WORDS[row.state] : WORDS.disconnected) : 'Signed in here.'}`)
  }
  return 0
}

async function login(home, agent, options, commands, print) {
  const { name } = AGENTS[agent]
  const resolved = agent === 'grok' ? grokProgram(commands.grok) : resolveCommand(commands[agent])
  mkdirSync(home.tasks, { recursive: true })
  const child = resolved && spawn(resolved.file, [...resolved.prefix, ...SIGN_IN[agent], ...options], { cwd: home.tasks, stdio: 'inherit', shell: false, ...(agent === 'grok' && { env: { ...process.env, GROK_FOLDER_TRUST: '1' } }) })
  const code = child ? await once(child, 'close').then(([exit]) => exit, () => null) : null
  if (code === null) {
    print(`${name} couldn't be started. Check that it is installed on this computer.`)
    return 1
  }
  if (code === 0) markSignedIn(home)
  const { seen, account } = await look(home, agent, commands[agent])
  if (code !== 0) {
    print(`${name}'s sign-in did not finish.`)
    return 1
  }
  if (seen.state === 'unclear') {
    print(`The sign-in to ${name} worked, but ${name} didn’t say which account it uses. Legan checks again within a minute.`)
    return 0
  }
  if (!account || pastDate(account)) {
    print(`${name} still isn't signed in on this computer. Run the command again.`)
    return 1
  }
  print(`${name} is signed in on this computer as ${describe(account)}. Legan uses it, unless you disconnected ${name} here or used another account before: then connect it in Legan (Router).`)
  return 0
}

async function disconnect(home, agent, print) {
  const config = home.readConfig()
  const { name } = AGENTS[agent]
  if (!config?.token) {
    print('This computer is not connected to Legan, so there is nothing to disconnect.')
    return 1
  }
  try {
    await createApi(config).disconnectAccount(agent)
    print(`Legan no longer uses ${name} on this computer. ${name} itself is still signed in here.`)
    return 0
  } catch (error) {
    print(error instanceof Revoked ? 'Legan no longer accepts this computer, so nothing here is connected.' : `Couldn't disconnect ${name}: ${error.message} It is still connected. Try again.`)
    return error instanceof Revoked ? 2 : 1
  }
}
