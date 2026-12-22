import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { homedir, hostname } from 'node:os'
import { realpathSync } from 'node:fs'

export const MODEL = 'claude-opus-5-6'
export const ISSUE = 'LEG-184'
export const REPO = 'https://github.com/Rickvu309/legan'
export const GROUPS = [
  ['q3-board-update', 'ban-le-chan-doan-van-hanh', 'series-a-logistics-memo'],
  ['gia-nhap-thi-truong-thu-cung', 'ra-soat-hop-dong-thue', 'family-office-follow-up'],
  ['tham-dinh-thuong-vu-bao-bi', 'family-office-follow-up'],
]
export const SHAPES = ['server/src/modules/documents', 'server/src/modules/decks', 'server/src/modules/runs', 'server/deck-engine', 'server/vendor', 'server/package.json', 'server/bun.lock', 'shared', 'runner', 'ci/outcome/tasks.mjs', 'ci/outcome/sources']
export const LIMITS = { night: 18, week: 45 }
export const WEEK_NIGHTS = 3
export const holdFor = artefacts => 1 + 2.2 * artefacts
export const SMALLEST = holdFor(1) + 0.9
export const BUSY = 0.5
const WEEK = 6.5 * 24 * 3600_000

export function changesSince(code, from) {
  const r = spawnSync('git', ['log', '--format=%h %s', `${from}..HEAD`, '--', ...SHAPES], { cwd: code, encoding: 'utf8' })
  if (r.status !== 0) return null
  return r.stdout.split('\n').filter(Boolean).map(line => ({ sha: line.split(' ')[0], subject: line.slice(line.indexOf(' ') + 1) }))
}

export function plan(state, { now, changed, all }) {
  if (state.week) return { kind: 'week', tasks: state.week.left, reason: `the weekly run still misses ${state.week.left.length} of ${state.week.of} tasks` }
  if (!state.weekAt || now - Date.parse(state.weekAt) >= WEEK) return { kind: 'week', tasks: all, reason: 'the weekly run of every task' }
  for (let i = 0; i < GROUPS.length; i++) {
    const group = ((state.next ?? 0) + i) % GROUPS.length
    const stale = GROUPS[group].filter(id => !state.last[id] || state.last[id].model !== MODEL || changed(state.last[id].commit))
    if (stale.length) return { kind: 'night', group, tasks: GROUPS[group], reason: `${stale.length} of ${GROUPS[group].length} tasks were last scored before a change that shapes a deliverable` }
  }
  return { kind: 'skip', tasks: [], reason: 'nothing that shapes a deliverable changed on main since the last scores' }
}

export const allowance = (state, kind) => Math.max(0, LIMITS[kind] - (kind === 'week' ? state.week?.spent ?? 0 : 0))

export function record(state, { session, scored, row, spent = 0 }) {
  const { at, kind, group, commit, dir, tasks } = session
  const last = { ...state.last }
  for (const id of scored) last[id] = { dir, commit, at, model: MODEL }
  const next = { ...state, last }
  delete next.session
  if (kind === 'night') {
    next.next = (group + 1) % GROUPS.length
    next.rows = [...(state.rows ?? []), row]
    return next
  }
  const left = tasks.filter(id => !scored.includes(id))
  const week = { at: state.week?.at ?? at, left, nights: (state.week?.nights ?? 0) + 1, of: state.week?.of ?? tasks.length, spent: (state.week?.spent ?? 0) + spent }
  const over = week.nights >= WEEK_NIGHTS || LIMITS.week - week.spent < SMALLEST
  if (left.length && !over) next.week = week
  else {
    next.weekAt = week.at
    delete next.week
  }
  const outcome = left.length ? `, week ${over ? 'incomplete' : 'goes on'}` : ''
  next.rows = [...(state.rows ?? []), { ...row, tasks: `${week.of - left.length} of ${week.of} this week`, result: `${row.result}${outcome}` }]
  return next
}

const sign = n => (n > 0 ? `+${n}` : String(n))
const day = at => at.slice(0, 10)

export function rowOf({ at, kind, commit, comparison, tasks, spent, dropped, note }) {
  const total = comparison?.totals.find(t => t.label === 'Overall')
  return { at, kind, commit, tasks, before: total?.before ?? null, after: total?.after ?? null, difference: total?.difference ?? null, threshold: total?.threshold ?? null, spent: Math.round(spent * 100) / 100, result: note ?? (dropped ? 'dropped' : total?.real ? 'better' : 'within noise') }
}

export function tableComment(rows) {
  return [
    '**Nightly deliverable score.** Each line compares a night with the last score on the same tasks, judged together. One line per run; a real drop gets its own comment.',
    '',
    '| Night | Main | Tasks | Last score | This night | Difference | Real from | Result | Cost at list price |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...rows.slice(-60).map(r => `| ${day(r.at)} | ${r.commit} | ${r.tasks} | ${r.before ?? '–'} | ${r.after ?? '–'} | ${r.difference === null ? '–' : sign(r.difference)} | ${r.threshold ?? '–'} | ${r.result} | $${r.spent.toFixed(2)} |`),
  ].join('\n')
}

export const droppedTotals = comparison => comparison.totals.filter(t => t.real && t.difference < 0)

export function dropComment({ comparison, from, to, commits, model }) {
  const drops = droppedTotals(comparison)
  return [
    `**The deliverable score dropped: ${drops.map(t => `${t.label.toLowerCase()} ${t.before} → ${t.after}, where ${t.threshold} points count as real`).join('; ')}.**`,
    '',
    '| Task | Last score | This night | Difference |',
    '| --- | --- | --- | --- |',
    ...comparison.rows.map(r => `| ${r.name} | ${r.before} | ${r.after} | ${sign(r.difference)} |`),
    '',
    `Commits that shape a deliverable, ${from}..${to}:`,
    '',
    ...(!commits ? [`- ${from} is no longer in main’s history, so the commits in between can’t be listed`] : commits.length ? commits.map(c => `- [${c.sha}](${REPO}/commit/${c.sha}) ${c.subject}`) : ['- none, so this may be the agent’s own variation']),
    '',
    `Both sides were judged together, median of three readings, by ${model}.`,
  ].join('\n')
}

const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export function scrub(text, { env = process.env, home = homedir(), secrets = [] } = {}) {
  const hidden = new Set(secrets)
  for (const [name, value] of Object.entries(env)) {
    if (/(TOKEN|KEY|SECRET|PASSWORD)$/.test(name) && value?.length >= 8) hidden.add(value)
    if (/BASE_URL$/.test(name) && URL.canParse(value)) hidden.add(new URL(value).host).add(new URL(value).hostname)
  }
  let out = text
  for (const value of [...hidden].sort((a, b) => b.length - a.length)) out = out.replace(new RegExp(escape(value), 'g'), '[hidden]')
  out = out.replace(/https?:\/\/[^\s)|\]]+/g, url => (url.startsWith(`${REPO}/`) ? url : '[link]'))
  out = out.replace(/\b(sk-|lin_api_|lin_oauth_|gh[opsu]_|github_pat_)[\w-]{8,}/g, '[hidden]')
  let real = home
  try {
    real = realpathSync(home)
  } catch {}
  for (const dir of new Set([real, home])) out = out.replace(new RegExp(`${escape(dir)}[^\\s)|\\]]*`, 'g'), '[path]')
  out = out.replace(/\/(home|Users)\/[^\s)|\]]+/g, '[path]')
  return out.replace(new RegExp(`\\b${escape(hostname())}\\b`, 'g'), '[host]')
}

export function stableId(name) {
  const hex = createHash('sha256').update(`legan-outcome ${ISSUE} ${name}`).digest('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

const notice = (name, body) => ({ id: stableId(name), name, body: scrub(body) })
export const noticeOf = {
  table: rows => notice('table', tableComment(rows)),
  drop: (session, details) => notice(`${session.at.slice(0, 19).replace(/:/g, '-')}-drop`, dropComment(details)),
}

export async function post({ id, body }, { key, issue = ISSUE, fetch = globalThis.fetch }) {
  const ask = async (query, variables) => {
    const res = await fetch('https://api.linear.app/graphql', { method: 'POST', headers: { 'content-type': 'application/json', authorization: key }, body: JSON.stringify({ query, variables }) })
    const answer = await res.json().catch(() => null)
    return { done: Boolean(answer?.data?.done?.comment?.id), why: `${res.status}${answer?.errors?.[0]?.message ? `: ${answer.errors[0].message}` : ''}` }
  }
  const updated = await ask('mutation($id: String!, $body: String!) { done: commentUpdate(id: $id, input: { body: $body }) { comment { id } } }', { id, body })
  if (updated.done) return id
  const made = await ask('mutation($id: String!, $issue: String!, $body: String!) { done: commentCreate(input: { id: $id, issueId: $issue, body: $body }) { comment { id } } }', { id, issue, body })
  if (!made.done) throw new Error(scrub(`Linear refused the comment (${made.why})`))
  return id
}

export function units({ node, checkout, path, home }) {
  const update = `cd ${checkout} && git fetch --quiet origin main && git checkout --quiet --detach origin/main && (cd server && bun install --frozen-lockfile --silent) && (cd app && bun install --frozen-lockfile --silent)`
  return {
    service: ['[Unit]', 'Description=Legan deliverable score, nightly', '', '[Service]', 'Type=oneshot', 'Nice=15', `Environment=PATH=${path}`, `Environment=HOME=${home}`, `ExecStartPre=/bin/sh -c '${update}'`, `ExecStart=${node} ${checkout}/ci/outcome.mjs nightly`, 'TimeoutStartSec=8h', ''].join('\n'),
    timer: ['[Unit]', 'Description=Legan deliverable score, nightly', '', '[Timer]', 'OnCalendar=*-*-* 19:00:00 UTC', 'Persistent=true', '', '[Install]', 'WantedBy=timers.target', ''].join('\n'),
  }
}
