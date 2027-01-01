import { StringDecoder } from 'node:string_decoder'
import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { stripVTControlCharacters } from 'node:util'
import { firstPart } from './cut.mjs'
import { WINDOWS, killTree, resolveCommand } from './launch.mjs'
import { hiding, redact } from './redact.mjs'

const TIMEOUT_MS = 2 * 60 * 1000
const MAX_OUTPUT = 1024 * 1024
const KILL_AGAIN_MS = 100
const GIVE_UP_MS = 5000
const REPOSITORY = /^github\.com\/([a-z0-9][a-z0-9-]*\/[a-z0-9._-]+)$/i
const COMMIT = /^[a-f0-9]{40}$/
const CURSOR = /^[A-Za-z0-9+/=_-]{1,400}$/
const JOB_ID = /^\d{1,20}$/
const PAGES = 8
const MOST_COMMENTS = 40
const MOST_CHECKS = 10
const TEXT_MAX = 2000
const AUTHOR_MAX = 100
const PATH_MAX = 300
const NAME_MAX = 200
const URL_MAX = 500
const ID_MAX = 40
const LOG_LINES = 60
const LOG_BEFORE = 45
const LOG_CHARS = 4_000
const ALL_LOGS = 20_000
const MAX_LOG_BYTES = 2_000_000
const EVENT_MAX = 180_000
const RAW_MAX = 100_000
const LEGAN_COMMENT = '<!-- legan-comment -->'
const INVISIBLE = /(?<=\p{Emoji})[\uFE0E\uFE0F]|(?<=[\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F])\u200D(?=\p{Extended_Pictographic})|(?<=[\p{L}\p{M}])(?<![a-zA-Z])[\u200C\u200D](?=[\p{L}\p{M}])|([\p{Cc}\p{Default_Ignorable_Code_Point}\u2800\u061C])/gu
const visible = line => line.replace(INVISIBLE, (match, remove) => remove ? '' : match)
const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z ?/
const MEMBERS = new Set(['OWNER', 'MEMBER', 'COLLABORATOR'])
const REVIEW_STATE = { CHANGES_REQUESTED: 'changes_requested', COMMENTED: 'commented', APPROVED: 'approved' }
const CHECK_FAILED = new Set(['failure', 'timed_out', 'startup_failure', 'cancelled', 'action_required'])
const STATUS_FAILED = new Set(['failure', 'error'])
const INHERITED = new Set(['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_COMMON_DIR', 'GIT_NAMESPACE', 'GH_REPO', 'GH_HOST', 'FORCE_COLOR', 'CLICOLOR_FORCE', 'GH_FORCE_TTY'])
const QUIETLY = { LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', SSH_ASKPASS_REQUIRE: 'never', GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', NO_COLOR: '1' }
const SIGNED_OUT = /HTTP 401|bad credentials|gh auth login/i
const OFFLINE = /could not resolve host|failed to connect|couldn't connect|connection (?:refused|reset|timed out|closed)|network is unreachable|operation timed out|no such host|i\/o timeout|tls handshake timeout|dial tcp|error connecting to|HTTP 50[234]|returned error: 50[234]|early eof|unexpected disconnect/i
const RATE = /api rate limit|rate limit exceeded|secondary rate limit|too many requests/i
const HOURLY = wait => `GitHub's hourly limit is used up. Wait up to ${wait}, then try again.`
const UNREADABLE = name => `GitHub's answer about the pull request on ${name} wasn't one Legan could read. Try again.`
const IDENTITY = 'query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){number url state headRefOid}}}'
const COMMENTS = 'query($owner:String!,$name:String!,$number:Int!,$threads:String,$reviews:String,$notes:String){repository(owner:$owner,name:$name){pullRequest(number:$number){number url reviewThreads(first:20,after:$threads){totalCount pageInfo{hasNextPage endCursor}nodes{isResolved isOutdated path line comments(first:100){totalCount pageInfo{hasNextPage endCursor}nodes{databaseId body createdAt url author{login __typename}authorAssociation viewerDidAuthor}}}}reviews(first:20,after:$reviews){totalCount pageInfo{hasNextPage endCursor}nodes{databaseId body state submittedAt url author{login __typename}authorAssociation viewerDidAuthor}}comments(first:20,after:$notes){totalCount pageInfo{hasNextPage endCursor}nodes{databaseId body createdAt url author{login __typename}authorAssociation viewerDidAuthor}}}}}'

class Failed extends Error {
  constructor(reason, message) {
    super(message)
    this.reason = reason
  }
}
class Stopped extends Error {}

const missed = () => new Failed('gh_missing', 'The GitHub command line tool, gh, is not installed on this computer. Install it from cli.github.com and run "gh auth login", then try again.')
const signedOut = () => new Failed('gh_signed_out', 'gh is signed out of GitHub on this computer. Run "gh auth login" there, then try again.')
const offline = () => new Failed('github_unreachable', "This computer couldn't reach GitHub. Check its connection, then try again.")
const refused = name => new Failed('pull_request_refused', UNREADABLE(name))

function exec(command, args, { signal, timeoutMs, log = () => {}, secrets, maxStdout = MAX_OUTPUT }) {
  return new Promise((ok, no) => {
    if (signal?.aborted) return no(new Stopped())
    const resolved = resolveCommand(command)
    if (!resolved) return ok({ missing: true, code: null, stdout: '', stderr: '', capped: false })
    const env = { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !INHERITED.has(key))), ...QUIETLY }
    const child = spawn(resolved.file, [...resolved.prefix, ...args], { cwd: tmpdir(), env, shell: false, windowsHide: true, detached: !WINDOWS, stdio: ['pipe', 'pipe', 'pipe'] })
    const out = { stdout: '', stderr: '' }
    let timedOut = false
    let capped = false
    let gone = false
    let again = null
    const kill = () => {
      if (gone) return
      try { process.kill(-child.pid, 'SIGKILL') } catch (error) { gone = error.code === 'ESRCH' }
    }
    const giveUp = () => {
      log('a command could not be stopped in 5 seconds, so the work goes on without waiting for it.')
      for (const pipe of child.stdio) pipe?.destroy()
      child.unref()
      finish({})
    }
    const end = () => {
      if (!child.pid || again) return
      if (WINDOWS) return void killTree(child.pid)
      const began = performance.now()
      again = setInterval(() => performance.now() - began < GIVE_UP_MS ? kill() : giveUp(), KILL_AGAIN_MS)
      kill()
    }
    const timer = timeoutMs > 0 ? setTimeout(() => { timedOut = true; end() }, timeoutMs) : null
    if (timeoutMs <= 0) timedOut = true
    signal?.addEventListener('abort', end, { once: true })
    const finish = result => {
      clearTimeout(timer)
      clearInterval(again)
      signal?.removeEventListener('abort', end)
      if (signal?.aborted) no(new Stopped())
      else ok({ code: null, ...out, timedOut, ...result })
    }
    const decoder = new StringDecoder('utf8')
    let remaining = maxStdout
    child.stdout.on('data', bytes => {
      if (capped) return
      out.stdout += decoder.write(bytes.subarray(0, remaining))
      remaining -= bytes.length
      if (remaining <= 0) { capped = true; end() }
    })
    child.stderr.setEncoding('utf8').on('data', text => { out.stderr = hiding(child, secrets).tail(text, 8_000) })
    child.once('error', error => finish({ missing: error.code === 'ENOENT', stderr: error.message, capped }))
    child.once('close', code => finish({ code, capped }))
    child.stdin.on('error', () => {})
    child.stdin.end()
    if (timeoutMs <= 0) end()
  })
}

function lastStatus(headers) {
  const found = [...String(headers).matchAll(/HTTP\/\d(?:\.\d)? (\d{3})/g)]
  return Number(found.at(-1)?.[1] ?? 0)
}

function terminalText(raw) {
  const text = String(raw ?? '')
  let from = 0
  const parts = []
  for (let at = text.indexOf('\x1B]'); at >= 0; at = text.indexOf('\x1B]', from)) {
    parts.push(text.slice(from, at))
    from = at + 2
    while (from < text.length && !'\x1B\x07\x9C\r\n'.includes(text[from])) from++
    if (text.startsWith('\x1B\\', from)) from += 2
    else if (text[from] === '\x07' || text[from] === '\x9C') from++
  }
  return stripVTControlCharacters(parts.join('') + text.slice(from))
}

function splitResponse(stdout) {
  const text = terminalText(stdout)
  if (!text.startsWith('HTTP/')) return { status: 0, headers: '', body: text }
  let at = 0
  while (at < text.length) {
    const cut = text.slice(at).search(/\r?\n\r?\n/)
    if (cut < 0) return { status: lastStatus(text.slice(at)), headers: text.slice(at), body: '' }
    const gap = text.slice(at + cut).startsWith('\r\n\r\n') ? 4 : 2
    const rest = text.slice(at + cut + gap)
    if (!rest.startsWith('HTTP/')) return { status: lastStatus(text.slice(at, at + cut)), headers: text.slice(at, at + cut), body: rest }
    at += cut + gap
  }
  return { status: 0, headers: '', body: text }
}

function waitOf(headers) {
  const reset = Number(/x-ratelimit-reset:\s*(\d+)/i.exec(headers)?.[1])
  if (!Number.isFinite(reset)) return 'an hour'
  const minutes = Math.ceil((reset * 1000 - Date.now()) / 60_000)
  if (minutes === 1) return '1 minute'
  if (minutes >= 2 && minutes <= 59) return `${minutes} minutes`
  return 'an hour'
}

function problemOf(result, name) {
  const { status, headers, body } = splitResponse(result.stdout)
  if ((result.code === 0 || result.capped) && (!status || status === 200) && !result.timedOut) return null
  const said = `${result.stderr}\n${body}`
  if (result.missing) return missed()
  if (result.code === 4 || SIGNED_OUT.test(said)) return signedOut()
  if (result.timedOut || OFFLINE.test(said)) return offline()
  if (status === 429 || RATE.test(said)) return new Failed('pull_request_refused', HOURLY(waitOf(headers)))
  if (/could not resolve to a (?:repository|pullrequest)|not found/i.test(said)) return refused(name)
  return null
}

const parsed = text => {
  try { return JSON.parse(text) } catch { return null }
}

function cleanLines(text) {
  return terminalText(text).split(/\r?\n|[\v\f\u0085\u2028\u2029]/).map(line => visible(line.replace(/\t/g, '  '))).join('\n')
}

export function hideHtml(text) {
  const open = /<!--|<(script|style|iframe)\b/gi
  let from = 0
  const pieces = []
  for (let found; (found = open.exec(text));) {
    let end = found.index
    while (end > from && (text[end - 1] === ' ' || text[end - 1] === '\t')) end--
    pieces.push(text.slice(from, end))
    if (found[1]) {
      const close = new RegExp(`</${found[1]}\\s*>`, 'gi')
      close.lastIndex = open.lastIndex
      if (!close.test(text)) { from = text.length; break }
      from = close.lastIndex
    } else {
      const at = text.indexOf('-->', open.lastIndex)
      if (at < 0) { from = text.length; break }
      from = at + 3
    }
    while (text[from] === ' ' || text[from] === '\t') from++
    if (end < found.index || text[from - 1] === ' ' || text[from - 1] === '\t') pieces.push(' ')
    open.lastIndex = from
  }
  return (pieces.join('') + text.slice(from)).replace(/<(?=!--|(?:script|style|iframe)\b)/gi, '&lt;')
}

function safeText(text, secrets) {
  const shown = redact(text, secrets)
  const plain = shown.replace(/\p{Default_Ignorable_Code_Point}/gu, '')
  if (plain === shown) return shown
  const hidden = redact(plain, secrets)
  return hidden === plain ? shown : hidden
}

function shownText(raw, secrets, { html = false } = {}) {
  const cutEarly = String(raw ?? '').length > RAW_MAX
  const plain = cleanLines(String(raw ?? '').slice(0, RAW_MAX))
  const text = safeText(html ? hideHtml(plain) : plain, secrets).trim()
  if (!text) return { text: '', cut: false }
  const kept = firstPart(text, TEXT_MAX)
  return { text: kept, cut: cutEarly || kept.length < text.length }
}

function httpsUrl(raw, secrets) {
  const text = String(raw ?? '')
  if (!text.startsWith('https://') || text.length > URL_MAX || /[\s\p{Cc}\p{Cf}]/u.test(text) || redact(text, secrets) !== text) return null
  try {
    const url = new URL(text)
    if (url.protocol !== 'https:' || url.username || url.password || url.hostname.toLowerCase() === '') return null
    return text
  } catch { return null }
}

function repoUrl(raw, name, secrets) {
  const text = httpsUrl(raw, secrets)
  if (!text) return null
  const path = new URL(text).pathname.toLowerCase()
  return path === `/${name.toLowerCase()}` || path.startsWith(`/${name.toLowerCase()}/`) ? text : null
}

function authorOf(node, secrets) {
  const login = shownText(node?.author?.login, secrets).text
  const bot = node?.author?.['__typename'] === 'Bot'
  return { author: firstPart(login, AUTHOR_MAX) || 'someone', ...(bot && { bot: true }), role: MEMBERS.has(String(node?.authorAssociation)) ? 'member' : 'other' }
}

function when(value) {
  const text = String(value ?? '')
  const at = new Date(text)
  return Number.isNaN(at.getTime()) ? null : at.toISOString()
}

function commentId(value) {
  const id = String(value ?? '')
  return /^[0-9]{1,40}$/.test(id) && id.length <= ID_MAX ? id : null
}

function oneComment(node, { name, secrets, kind, path, line, outdated, state }) {
  if (!node || typeof node !== 'object') return null
  if (node.viewerDidAuthor === true && String(node.body ?? '').includes(LEGAN_COMMENT)) return null
  const id = commentId(node.databaseId)
  const url = repoUrl(node.url, name, secrets)
  const at = when(node.createdAt ?? node.submittedAt)
  const { text, cut } = shownText(node.body, secrets, { html: true })
  if (!id || !url || !at || !text) return null
  const who = authorOf(node, secrets)
  const place = {}
  if (typeof path === 'string' && path.trim()) {
    const cleaned = firstPart(shownText(path, secrets).text, PATH_MAX)
    if (cleaned) place.path = cleaned
  }
  if (Number.isSafeInteger(line) && line >= 1) place.line = line
  return {
    id, kind, ...who, ...place, ...(outdated && { outdated: true }), ...(state && { state }), text, ...(cut && { cut: true }), url, at,
  }
}

function connection(value) {
  const nodes = Array.isArray(value?.nodes) ? value.nodes : []
  const page = value?.pageInfo && typeof value.pageInfo === 'object' ? value.pageInfo : {}
  const total = Number(value?.totalCount)
  return { nodes, next: page.hasNextPage === true, cursor: typeof page.endCursor === 'string' ? page.endCursor : '', total: Number.isSafeInteger(total) && total >= 0 ? total : null }
}

function threadComments(thread, name, secrets) {
  if (!thread || thread.isResolved !== false) return []
  const path = typeof thread.path === 'string' ? thread.path : undefined
  const line = Number.isSafeInteger(thread.line) ? thread.line : undefined
  const outdated = thread.isOutdated === true
  const { nodes, next, total } = connection(thread.comments)
  const items = nodes.flatMap(node => {
    const made = oneComment(node, { name, secrets, kind: 'line', path, line, outdated })
    return made ? [made] : []
  })
  const left = next ? Math.max(items.length === 0 ? 1 : 0, (total ?? nodes.length + 1) - nodes.length) : 0
  return { items, left }
}

function reviewOf(node, name, secrets) {
  const state = REVIEW_STATE[String(node?.state)]
  if (node?.state === 'PENDING' || node?.state == null) return null
  return oneComment(node, { name, secrets, kind: 'review', ...(state && { state }) })
}

function newestReviews(nodes, name, secrets) {
  const ordered = nodes.filter(node => node && typeof node === 'object').toSorted((a, b) => String(b.submittedAt ?? '').localeCompare(String(a.submittedAt ?? '')))
  const seen = new Set()
  const items = []
  for (const node of ordered) {
    if (node.state === 'PENDING' || node.state == null) continue
    const login = String(node.author?.login ?? '').toLowerCase()
    const key = login || `id:${node.databaseId}`
    if (seen.has(key)) continue
    seen.add(key)
    const made = reviewOf(node, name, secrets)
    if (made) items.push(made)
  }
  return items
}

function groupsOf(pull, name, secrets) {
  const threads = connection(pull?.reviewThreads)
  const reviews = connection(pull?.reviews)
  const notes = connection(pull?.comments)
  const groups = []
  let left = 0
  for (const thread of threads.nodes) {
    const found = threadComments(thread, name, secrets)
    if (!found.items?.length && !found.left) continue
    left += found.left ?? 0
    if (!found.items?.length) continue
    groups.push({ at: found.items.map(item => item.at).toSorted().at(-1), items: found.items })
  }
  for (const item of newestReviews(reviews.nodes, name, secrets)) groups.push({ at: item.at, items: [item] })
  for (const node of notes.nodes) {
    const item = oneComment(node, { name, secrets, kind: 'general' })
    if (item) groups.push({ at: item.at, items: [item] })
  }
  groups.sort((a, b) => b.at.localeCompare(a.at) || 0)
  const flat = groups.flatMap(group => group.items)
  const sent = flat.slice(0, MOST_COMMENTS)
  left += flat.length - sent.length
  for (const part of [threads, reviews, notes]) if (part.next) left += Math.max(1, (part.total ?? part.nodes.length + 1) - part.nodes.length)
  return { comments: sent, left }
}

function jobIdOf(raw, name) {
  const text = httpsUrl(raw, [])
  if (!text) return null
  const url = new URL(text)
  if (url.hostname.toLowerCase() !== 'github.com') return null
  const owner = `/${name.toLowerCase()}/`
  if (!url.pathname.toLowerCase().startsWith(owner)) return null
  const path = url.pathname.slice(owner.length)
  const modern = /^actions\/runs\/\d+\/job\/(\d{1,20})$/i.exec(path)
  const older = /^runs\/(\d{1,20})$/i.exec(path)
  const id = modern?.[1] ?? older?.[1] ?? ''
  return JOB_ID.test(id) ? id : null
}

function cleanLogLine(raw) {
  const shown = terminalText(raw).replace(/\t/g, '  ')
  const last = shown.slice(shown.lastIndexOf('\r') + 1).replace(STAMP, '')
  return visible(last)
}

function fitLines(lines) {
  const text = lines.join('\n').trim()
  if (text.length <= LOG_CHARS) return text
  const errorAt = lines.findLastIndex(line => line.includes('##[error]'))
  if (errorAt < 0) {
    const end = text.slice(-LOG_CHARS)
    return end.slice(end.indexOf('\n') + 1)
  }
  const before = lines.slice(0, errorAt)
  const after = lines.slice(errorAt + 1)
  const kept = [firstPart(lines[errorAt], LOG_CHARS)]
  let size = lines[errorAt].length
  for (const line of after) {
    if (size + 1 + line.length > LOG_CHARS) break
    kept.push(line)
    size += 1 + line.length
  }
  for (let i = before.length - 1; i >= 0; i--) {
    const line = before[i]
    if (size + 1 + line.length > LOG_CHARS) break
    kept.unshift(line)
    size += 1 + line.length
  }
  return kept.join('\n')
}

export function usefulLog(body, secrets, capped) {
  const linesOfLog = String(body ?? '').split(/\r?\n/).map(cleanLogLine)
  if (capped && linesOfLog.length > 1) linesOfLog.pop()
  const hidden = safeText(linesOfLog.join('\n'), secrets)
  const tail = []
  const before = []
  let shot = null
  let seen = 0
  for (const cleaned of hidden.split('\n')) {
    seen++
    tail.push(cleaned)
    if (tail.length > LOG_LINES) tail.shift()
    if (cleaned.includes('##[error]')) shot = [...before, cleaned]
    else if (shot && shot.length < LOG_LINES) shot.push(cleaned)
    before.push(cleaned)
    if (before.length > LOG_BEFORE) before.shift()
  }
  const lines = shot ?? tail
  const text = fitLines(lines)
  const cut = capped || seen > lines.length || text.length < lines.join('\n').trim().length
  return { text, ...(cut && text && { cut: true }) }
}

function checkName(raw, secrets) {
  return firstPart(shownText(raw, secrets).text, NAME_MAX)
}

function actionsOf(url, app, name) {
  return jobIdOf(url, name) ? 'actions' : String(app?.slug ?? '') === 'github-actions' ? 'unreadable' : 'other'
}

function within(feedback) {
  let next = feedback
  const size = () => Buffer.byteLength(JSON.stringify(next))
  while (size() > EVENT_MAX && next.comments.length) {
    next = { ...next, comments: next.comments.slice(0, -1), more: { ...next.more, comments: (next.more?.comments ?? 0) + 1 } }
  }
  while (size() > EVENT_MAX && next.checks.some(check => check.log)) {
    next = { ...next, checks: next.checks.map(({ log, ...rest }) => log ? { ...rest, cut: true } : rest) }
  }
  if (!next.more?.comments) delete next.more?.comments
  if (!next.more?.checks) delete next.more?.checks
  if (next.more && !Object.keys(next.more).length) delete next.more
  return size() > EVENT_MAX ? { ...next, comments: [], checks: next.checks.map(({ name, url, why }) => ({ name, ...(url && { url }), ...(why && { why }) })) } : next
}

function said(number, feedback, partial) {
  const commentCount = feedback.comments.length + (feedback.more?.comments ?? 0)
  const checkCount = feedback.checks.length + (feedback.more?.checks ?? 0)
  if (partial) return `Pull request #${number} has ${checkCount} known failed checks. Other checks may be missing.`
  const comments = feedback.unread?.includes('comments') ? null : `${commentCount} comment${commentCount === 1 ? '' : 's'}`
  const checks = feedback.unread?.includes('checks') ? null : `${checkCount} failed check${checkCount === 1 ? '' : 's'}`
  const parts = [comments, checks].filter(Boolean)
  const missing = [feedback.unread?.includes('comments') && 'comments', feedback.unread?.includes('checks') && 'checks'].filter(Boolean)
  const body = parts.length ? parts.join(' and ') : 'nothing to report'
  const tail = missing.length ? ` Its ${missing.join(' and ')} could not be read.` : ''
  return `Pull request #${number} has ${body}.${tail}`
}

function requireOpen(pull, again = false) {
  if (pull?.state === 'OPEN') return
  const state = pull?.state === 'MERGED' ? 'merged' : pull?.state === 'CLOSED' ? 'closed' : null
  throw new Failed('pull_request_refused', state
    ? `The pull request was ${state}${again ? ' during this read' : ''}. Open the work order to see its latest state.`
    : 'Legan couldn’t confirm that the pull request is still open. Read it again.')
}

async function feedbackWork(work, { repo, commands, signal, onStep, checkAccess, log, timeoutMs, secrets }) {
  const [, name] = REPOSITORY.exec(work.repository) ?? []
  if (!name) throw new Failed('not_github', `Legan opens pull requests on GitHub only, and this work order uses ${work.repository}.`)
  if (!repo || repo.key.toLowerCase() !== work.repository.toLowerCase()) throw new Failed('repo_missing', `${name} isn't added on this computer.`)
  if (!Number.isSafeInteger(work.pullRequest) || work.pullRequest < 1) throw refused(name)
  const [owner, repoName] = name.split('/')
  const deadline = performance.now() + timeoutMs
  const left = () => Math.max(0, deadline - performance.now())
  const gh = commands.gh ?? 'gh'
  onStep('Reading the pull request')

  async function call(args, { maxStdout = MAX_OUTPUT, soft = false } = {}) {
    if (checkAccess) {
      try { await checkAccess() } catch (error) {
        if (error?.code === 'factory_access_lost') throw new Stopped()
        throw error
      }
    }
    const remaining = left() - (soft ? Math.min(5000, timeoutMs / 4) : 0)
    if (remaining <= 0) throw offline()
    const result = await exec(gh, args, { signal, timeoutMs: remaining, log, secrets, maxStdout })
    const failure = problemOf(result, name)
    const hard = failure && (result.timedOut || !soft || failure.reason === 'gh_missing' || failure.reason === 'gh_signed_out' || failure.message.startsWith("GitHub's hourly limit"))
    if (hard) throw failure

    return { ...splitResponse(result.stdout), code: result.code, stderr: result.stderr, capped: result.capped }
  }

  function graphql(query, fields) {
    const args = ['api', 'graphql', '--hostname', 'github.com', '--include', '-f', `query=${query}`, '-f', `owner=${owner}`, '-f', `name=${repoName}`, '-F', `number=${work.pullRequest}`]
    for (const [key, value] of Object.entries(fields)) if (value && CURSOR.test(value)) args.push('-f', `${key}=${value}`)
    return call(args).then(result => {
      const errors = parsed(result.body)?.errors
      if (errors?.length) throw problemOf({ ...result, code: 1, stdout: JSON.stringify(errors) }, name) ?? refused(name)
      return result
    })
  }

  async function readJson(args) {
    const result = await call(args)
    if (result.code !== 0 || (result.status && result.status !== 200)) {
      const failure = problemOf({ ...result, stdout: `${result.headers}\n${result.body}`, missing: false, timedOut: false }, name)
      if (failure?.message.startsWith("GitHub's hourly limit")) throw failure
      if (result.status === 403 || result.status === 401) return { denied: result.status === 401 ? signedOut() : true, status: result.status }
      if (result.status === 410) return { expired: true }
      throw failure ?? (result.code === 0 ? null : refused(name)) ?? refused(name)
    }
    return { json: parsed(result.body) }
  }

  const identity = await graphql(IDENTITY, {})
  if (identity.code !== 0) throw problemOf({ stdout: identity.body, stderr: identity.stderr, code: identity.code, missing: false, timedOut: false }, name) ?? refused(name)
  const pull = parsed(identity.body)?.data?.repository?.pullRequest
  const number = Number(pull?.number)
  const head = String(pull?.headRefOid ?? '').toLowerCase()
  const url = String(pull?.url ?? '')
  const expected = `https://github.com/${name}/pull/${work.pullRequest}`
  if (number !== work.pullRequest || url.toLowerCase() !== expected.toLowerCase() || !COMMIT.test(head)) throw refused(name)

  requireOpen(pull)

  async function comments() {
    const cursors = {}
    const done = new Set()
    let page = 0
    let pullPage = null
    const merged = { reviewThreads: { nodes: [], pageInfo: {}, totalCount: 0 }, reviews: { nodes: [], pageInfo: {}, totalCount: 0 }, comments: { nodes: [], pageInfo: {}, totalCount: 0 } }
    while (page < PAGES) {
      page++
      const result = await graphql(COMMENTS, cursors)
      if (result.code !== 0) throw problemOf({ stdout: result.body, stderr: result.stderr, code: result.code, missing: false, timedOut: false }, name) ?? refused(name)
      const body = parsed(result.body)
      const found = body?.data?.repository?.pullRequest
      if (!found || Number(found.number) !== work.pullRequest || String(found.url ?? '').toLowerCase() !== expected.toLowerCase()) throw refused(name)
      pullPage = found
      let again = false
      for (const [key, field] of [['reviewThreads', 'threads'], ['reviews', 'reviews'], ['comments', 'notes']]) {
        if (done.has(key)) continue
        const part = connection(found[key])
        if (!part.next) done.add(key)
        merged[key].nodes.push(...part.nodes)
        merged[key].totalCount = part.total ?? merged[key].totalCount
        merged[key].pageInfo = { hasNextPage: part.next, endCursor: part.cursor }
        if (part.next && CURSOR.test(part.cursor) && part.cursor !== cursors[field]) {
          cursors[field] = part.cursor
          again = true
        } else if (part.next) merged[key].pageInfo = { hasNextPage: true, endCursor: '' }
      }
      if (!again) break
    }
    return groupsOf({ ...pullPage, ...merged }, name, secrets)
  }

  async function failedChecks() {
    const runs = await readJson(['api', '--hostname', 'github.com', '--include', `repos/${owner}/${repoName}/commits/${head}/check-runs?per_page=100`])
    if (runs?.denied === true) return actionsFallback()
    if (runs?.denied instanceof Failed) throw runs.denied
    if (!Array.isArray(runs?.json?.check_runs)) throw refused(name)
    let statuses = null
    try { statuses = await readJson(['api', '--hostname', 'github.com', '--include', `repos/${owner}/${repoName}/commits/${head}/status?per_page=100`]) } catch (error) {
      if (error instanceof Stopped || error instanceof Failed && (error.reason === 'gh_missing' || error.reason === 'gh_signed_out' || error.message.startsWith("GitHub's hourly limit"))) throw error
    }
    const checks = []
    const list = Array.isArray(runs.json.check_runs) ? runs.json.check_runs : []
    for (const run of list) {
      if (!run || !CHECK_FAILED.has(String(run.conclusion))) continue
      const nameOf = checkName(run.name, secrets) || 'Unnamed check'
      const address = httpsUrl(run.details_url ?? run.html_url, secrets)
      const kind = actionsOf(run.details_url ?? run.html_url, run.app, name)
      if (kind === 'other') checks.push({ name: nameOf, ...(address && { url: address }), why: 'not_actions' })
      else if (kind === 'unreadable') checks.push({ name: nameOf, ...(address && { url: address }), why: 'not_readable' })
      else checks.push({ name: nameOf, url: address, id: jobIdOf(address, name) })
    }
    const statusList = Array.isArray(statuses?.json?.statuses) ? statuses.json.statuses : []
    for (const status of statusList) {
      if (!status || !STATUS_FAILED.has(String(status.state))) continue
      const nameOf = checkName(status.context, secrets) || 'Unnamed check'
      const address = httpsUrl(status.target_url, secrets)
      checks.push({ name: nameOf, ...(address && { url: address }), why: 'not_actions' })
    }
    const total = Number(runs.json.total_count)
    const packed = await pack(checks)
    const partial = !Array.isArray(statuses?.json?.statuses) || total > list.length || statuses.json.total_count > statusList.length
    return { checks: packed.sent, left: packed.extra, partial }
  }

  async function actionsFallback() {
    const runs = await readJson(['api', '--hostname', 'github.com', '--include', `repos/${owner}/${repoName}/actions/runs?head_sha=${head}&per_page=100`])
    if (!runs?.json || runs.denied) return { unread: true }
    const found = []
    for (const run of Array.isArray(runs.json.workflow_runs) ? runs.json.workflow_runs : []) {
      if (String(run?.head_sha ?? '').toLowerCase() !== head || !CHECK_FAILED.has(String(run?.conclusion))) continue
      if (!JOB_ID.test(String(run.id ?? ''))) continue
      const jobs = await readJson(['api', '--hostname', 'github.com', '--include', `repos/${owner}/${repoName}/actions/runs/${run.id}/jobs?per_page=100`])
      for (const job of Array.isArray(jobs?.json?.jobs) ? jobs.json.jobs : []) {
        if (!job || !CHECK_FAILED.has(String(job.conclusion))) continue
        const nameOf = checkName(job.name, secrets) || 'Unnamed check'
        if (!JOB_ID.test(String(job.id ?? ''))) {
          found.push({ name: nameOf, why: 'not_readable' })
          continue
        }
        found.push({ name: nameOf, url: httpsUrl(job.html_url, secrets), id: String(job.id) })
      }
    }
    const packed = await pack(found)
    return { checks: packed.sent, left: packed.extra, partial: true }
  }

  async function actionsLog(check) {
    const giveUp = error => {
      if (error instanceof Stopped || error instanceof Failed && (error.reason === 'github_unreachable' || error.reason === 'gh_missing' || error.reason === 'gh_signed_out' || error.message.startsWith("GitHub's hourly limit"))) throw error
      return null
    }
    const job = await readJson(['api', '--hostname', 'github.com', '--include', `repos/${owner}/${repoName}/actions/jobs/${check.id}`]).catch(giveUp)
    const step = Array.isArray(job?.json?.steps) ? job.json.steps.find(item => CHECK_FAILED.has(String(item?.conclusion))) : null
    const stepName = step ? checkName(step.name, secrets) : ''
    const named = { name: check.name, ...(check.url && { url: check.url }), ...(stepName && { step: stepName }) }
    const result = await call(['api', '--hostname', 'github.com', '--include', `repos/${owner}/${repoName}/actions/jobs/${check.id}/logs`], { maxStdout: MAX_LOG_BYTES, soft: true }).catch(giveUp)
    const status = result?.status || job?.status || 0
    if (status === 410 || job?.expired) return { ...named, why: 'expired' }
    if (!result?.body || (status && status !== 200) || (result.code !== 0 && !result.capped)) return { ...named, why: 'not_readable' }
    const kept = usefulLog(result.body, secrets, result.capped)
    if (!kept.text) return { ...named, why: 'not_readable' }
    return { ...named, log: kept.text, ...(kept.cut && { cut: true }) }
  }

  async function pack(checks) {
    const ordered = checks.toSorted((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : (a.url ?? '') < (b.url ?? '') ? -1 : 1)
    const sent = []
    let used = 0
    let stopped = false
    for (const item of ordered.slice(0, MOST_CHECKS)) {
      let check = item
      if (item.id) {
        const { id: _id, ...named } = item
        if (stopped || !left()) check = { ...named, why: 'not_readable' }
        else if (used >= ALL_LOGS) check = { ...named, cut: true }
        else {
          try { check = await actionsLog(item) } catch (error) {
            if (!(error instanceof Failed) || error.reason === 'gh_missing' || error.reason === 'gh_signed_out') throw error
            stopped = true
            check = { ...named, why: 'not_readable' }
          }
        }
      }
      if (!check.log) { sent.push(check); continue }
      const room = ALL_LOGS - used
      if (check.log.length <= room) { sent.push(check); used += check.log.length; continue }
      const shorter = firstPart(check.log, room)
      sent.push({ ...check, log: shorter, cut: true })
      used += shorter.length
    }
    return { sent, extra: Math.max(0, ordered.length - MOST_CHECKS) }
  }

  let commentsRead = null
  let commentsFailure = null
  try { commentsRead = await comments() } catch (error) {
    if (error instanceof Stopped || error instanceof Failed && (error.reason === 'gh_missing' || error.reason === 'gh_signed_out')) throw error
    commentsFailure = error instanceof Failed ? error : refused(name)
  }
  let checksRead = null
  let checksFailure = null
  try { checksRead = await failedChecks() } catch (error) {
    if (error instanceof Stopped || error instanceof Failed && (error.reason === 'gh_missing' || error.reason === 'gh_signed_out')) throw error
    checksFailure = error instanceof Failed ? error : refused(name)
  }
  if (checksRead?.unread) checksFailure = checksFailure ?? refused(name)
  const unread = [!commentsRead && 'comments', (!checksRead || checksRead.unread) && 'checks'].filter(Boolean)
  if (unread.length === 2) throw [commentsFailure, checksFailure].find(error => error?.message.startsWith("GitHub's hourly limit")) ?? commentsFailure ?? checksFailure ?? offline()
  let latest = null
  try {
    const last = await graphql(IDENTITY, {})
    latest = parsed(last.body)?.data?.repository?.pullRequest
  } catch (error) {
    if (error instanceof Stopped) throw error
  }
  requireOpen(latest, true)
  if (latest.number !== number || latest.headRefOid !== head || latest.url?.toLowerCase() !== expected.toLowerCase()) throw new Failed('pull_request_refused', 'The pull request changed during this read. Read it again.')
  if (checksRead?.partial) unread.push('checks')
  const feedback = within({
    number: work.pullRequest,
    head,
    readAt: new Date().toISOString(),
    comments: commentsRead?.comments ?? [],
    checks: checksRead?.checks ?? [],
    ...((commentsRead?.left || checksRead?.left) && { more: { ...(commentsRead?.left ? { comments: commentsRead.left } : {}), ...(checksRead?.left ? { checks: checksRead.left } : {}) } }),
    ...(unread.length && { unread }),
  })
  return { type: 'done', text: said(work.pullRequest, feedback, checksRead?.partial), feedback }
}

export async function feedback(work, { repo = null, commands = {}, signal, onStep = () => {}, checkAccess, log = () => {}, timeoutMs = TIMEOUT_MS, secrets = [] } = {}) {
  try {
    return await feedbackWork(work, { repo, commands, signal, onStep, checkAccess, log, timeoutMs, secrets })
  } catch (error) {
    if (error instanceof Stopped) return { type: 'stopped' }
    if (error instanceof Failed) return { type: 'failed', error: error.message, reason: error.reason }
    return { type: 'failed', error: "This computer couldn't reach GitHub. Check its connection, then try again.", reason: 'github_unreachable' }
  }
}
