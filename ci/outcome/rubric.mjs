import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { copyFile, cp, mkdtemp, readdir, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { MARGIN } from './ledger.mjs'

export const CRITERIA = [
  { id: 'storyline', label: 'Answer-first storyline', deck: 'Opens with the answer; every slide title is a full-sentence takeaway, and the titles read in order tell the whole story.', report: 'Opens with the answer and recommendation; headings carry the argument; each section earns its place.' },
  { id: 'evidence', label: 'Evidence and number accuracy', deck: 'Every number matches the sources and the facts list; claims are backed and sourced; nothing invented.', report: 'Every number matches the sources and the facts list; claims are backed and sourced; nothing invented.' },
  { id: 'design', label: 'Visual design and hierarchy', deck: 'Clean grid, consistent type and color, one message per slide, charts that make the point at a glance, no clutter or wasted space.', report: 'Clear heading hierarchy, readable body, tables and lists that aid scanning, consistent formatting, sensible page breaks.' },
  { id: 'completeness', label: 'Complete for the request and audience', deck: 'Covers everything the request asks for at the depth the audience needs, with clear next steps.', report: 'Covers everything the request asks for at the depth the audience needs, with clear recommendations or next steps.' },
  { id: 'language', label: 'Language quality', deck: 'Crisp, precise professional language with no padding; natural, idiomatic Vietnamese with correct diacritics where the language is Vietnamese.', report: 'Crisp, precise professional language with no padding; natural, idiomatic Vietnamese with correct diacritics where the language is Vietnamese.' },
  { id: 'ready', label: 'Ready to send', deck: 'No placeholders, empty boxes, repeated slides, glued units, overflow or other artefacts; could go to the client now.', report: 'No placeholders, repeated headings, glued units, broken tables or other artefacts; could go to the client now.' },
]

export const SCORER = 2
export const ANCHORS = {
  storyline: ['the first page gives the answer, the reasons and the decision asked for, and the headings alone tell the argument', 'one or two headings name a topic instead of a finding, or one key point sits too late', 'the reader has to read past the first page to learn the answer or what to decide, or most headings are topic labels'],
  evidence: ['every number and conclusion you checked follows from the sources, and outside facts are cited', 'one outside fact has no source, or one derived number has no working shown', 'one conclusion does not follow from the sources, or two passages disagree'],
  design: ['you would not move, resize or restyle anything', 'one page or slide has poor spacing, an awkward break or a plain chart', 'several pages or slides are half empty, dense or misaligned, or a chart does not show its point'],
  completeness: ['everything asked for is there at the depth this reader needs, with owners and dates for actions', 'one asked-for item is thin, or an action has no owner or date', 'an asked-for item is missing, or a fact in the sources that changes the decision is left out'],
  language: ['no sentence you would edit', 'a few loose, stiff or casual phrases', 'repeated padding, unclear sentences or unnatural Vietnamese'],
  ready: ['you would send it now without opening it again', 'one cosmetic thing to fix first', 'a visible leftover, a broken element or a missing sender or date'],
}
const SOURCES = join(import.meta.dirname, 'sources')
const withoutUrls = text => String(text).replace(/https?:\/\/\S+/g, '[url]')

const claude = () => [process.env.OUTCOME_JUDGE_CLAUDE, join(homedir(), '.local/bin/claude')].find(p => p && existsSync(p)) ?? 'claude'
const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDECODE|CLAUDE_CODE_|CLAUDE_PID|CLAUDE_AGENT_SDK_|CLAUDE_EFFORT|LEGAN_)/.test(k)))

export function judgePrompt({ kind, lang, task, text, pageNames, sourceNames = [] }) {
  const step = task?.steps?.find(s => s.kind === kind)
  const bar = kind === 'deck' ? 'a McKinsey or BCG engagement deck ready for a client steering committee' : 'a partner-ready memo from a top consulting, law or investment firm'
  const facts = task?.facts?.length ? task.facts.map(f => `- ${f.label} (expected text matching /${f.pattern}/i)`).join('\n') : '- none given; judge accuracy against the content itself'
  return [
    `You are a demanding partner reviewing a ${kind === 'deck' ? 'slide deck (PPTX)' : 'report (DOCX)'} before it goes to a client. The bar is ${bar}. Score it against that bar, not against typical AI output.`,
    '',
    `Language of the work: ${lang === 'vi' ? 'Vietnamese' : 'English'}.`,
    `What a consulting-grade answer contains: ${task?.brief ?? 'not given; infer it from the request and the content.'}`,
    `What the person asked for: ${step?.message ?? 'not given.'}`,
    'Facts a correct answer must carry, from the source files:',
    facts,
    '',
    `First use the Read tool on every page image in the current folder, in order: ${pageNames.join(', ')}. Look at each one; layout, hierarchy, empty boxes, overflow and charts only show in the images.`,
    '',
    ...(sourceNames.length ? [`Then read every source file the work had to use: ${sourceNames.join(', ')}. Check the numbers and claims in the work against them; a wrong or invented figure is a serious fault.`, ''] : []),
    'Then give each criterion a level from 1 to 5. Name the worst fault you saw first, then find the level that describes it. The worst fault sets the level: a fault that fits 3 can never earn a 4, however good the rest is. 2: several faults of the level 3 kind, or one that would embarrass the sender. 1: not usable for this criterion.',
    'What the levels look like:',
    ...CRITERIA.flatMap(c => [`- ${c.id} (${c.label}): ${c[kind]}`, ...ANCHORS[c.id].map((text, i) => `  - ${5 - i}: ${text}.`)]),
    '',
    'Reply with only this JSON object and nothing else, one entry per criterion in this order. "worst" is the worst fault in one sentence, naming the slide or page and what you saw, or "none". "why" is one more sentence on why this level and not the next:',
    JSON.stringify({ criteria: CRITERIA.map(c => ({ id: c.id, worst: '', why: '', score: 0 })) }),
    '',
    'Text extracted from the file, for checking numbers and wording:',
    '<extracted>',
    text,
    '</extracted>',
  ].join('\n')
}

export function parseVerdict(resultText) {
  const start = resultText.indexOf('{'), end = resultText.lastIndexOf('}')
  if (start < 0 || end < start) throw new Error('judge reply has no JSON object')
  const parsed = JSON.parse(resultText.slice(start, end + 1))
  const byId = new Map((parsed.criteria ?? []).map(c => [c.id, c]))
  const criteria = CRITERIA.map(({ id, label }) => {
    const c = byId.get(id)
    if (!c) throw new Error(`judge reply misses criterion ${id}`)
    if (!Number.isInteger(c.score) || c.score < 1 || c.score > 5) throw new Error(`judge level for ${id} is not an integer 1..5: ${c.score}`)
    if (typeof c.worst !== 'string' || !c.worst.trim()) throw new Error(`judge named no worst fault for ${id}`)
    return { id, label, score: c.score, why: [c.worst, c.why].map(t => t?.trim()).filter(Boolean).join(' ') }
  })
  const mean = criteria.reduce((s, c) => s + c.score, 0) / criteria.length
  return { criteria, score: Math.round(((mean - 1) / 4) * 1000) / 10 }
}

export const CALL_CAP = 0.6

export async function ask(prompt, { cwd, model, effort = null, ledger = null, cap = CALL_CAP }) {
  if (!ledger) return call(prompt, { cwd, model, effort })
  const item = await ledger.reserve('judge', cap + MARGIN)
  let cost
  try {
    return await call(prompt, { cwd, model, effort, cap, paid: usd => (cost = usd) })
  } finally {
    ledger.settle(item, cost)
  }
}

function call(prompt, { cwd, model, effort = null, cap = null, paid = () => {} }) {
  const args = ['-p', '--model', model, '--output-format', 'json', '--tools', 'Read', '--allowedTools', 'Read', '--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence', ...(effort ? ['--effort', effort] : []), ...(cap ? ['--max-budget-usd', String(cap)] : [])]
  return new Promise((ok, fail) => {
    const child = spawn(claude(), args, { cwd, env: cleanEnv(), stdio: ['pipe', 'pipe', 'pipe'] })
    let out = '', err = ''
    const timer = setTimeout(() => child.kill('SIGKILL'), 15 * 60_000)
    child.stdout.on('data', d => (out += d))
    child.stderr.on('data', d => (err += d))
    child.on('error', fail)
    child.on('close', code => {
      clearTimeout(timer)
      try {
        const envelope = JSON.parse(out)
        paid(envelope.total_cost_usd)
        if (envelope.is_error) return fail(new Error(`judge errored: ${withoutUrls(envelope.result ?? err)}`))
        ok(envelope)
      } catch {
        fail(new Error(`judge exited ${code} without JSON: ${withoutUrls(err || out).slice(0, 400)}`))
      }
    })
    child.stdin.end(prompt)
  })
}

export async function copySources(task, dir) {
  const from = task?.sourceDir ?? join(SOURCES, task?.id ?? 'none')
  if (!existsSync(from)) return []
  await cp(from, join(dir, 'sources'), { recursive: true })
  return (await readdir(from)).sort().map(f => `sources/${f}`)
}

export function median(list) {
  const sorted = [...list].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

export function combine(readings) {
  const score = median(readings.map(r => r.score))
  const typical = [...readings].sort((a, b) => Math.abs(a.score - score) - Math.abs(b.score - score))[0]
  return { ...typical, score, readings: readings.map(r => r.score) }
}

export async function allDone(promises) {
  const settled = await Promise.allSettled(promises)
  const failed = settled.find(r => r.status === 'rejected')
  if (failed) throw failed.reason
  return settled.map(r => r.value)
}

export async function judgeArtifact({ readings = 3, ...input }) {
  return combine(await allDone(Array.from({ length: readings }, () => readOnce(input))))
}

async function readOnce({ pages, kind, lang, task, text, model = 'opus', ledger = null }) {
  if (!pages.length) throw new Error('no page pictures to judge')
  const dir = await mkdtemp(join(tmpdir(), 'judge-'))
  try {
    const pageNames = []
    for (const [i, page] of pages.entries()) {
      const name = `page-${i + 1}.png`
      await copyFile(page, join(dir, name))
      pageNames.push(name)
    }
    const sourceNames = await copySources(task, dir)
    const prompt = judgePrompt({ kind, lang, task, text, pageNames, sourceNames })
    const errors = []
    for (let attempt = 1; attempt <= 2; attempt++) {
      const envelope = await ask(prompt, { cwd: dir, model, ledger })
      try {
        return { ...parseVerdict(envelope.result ?? ''), model, raw: { result: envelope.result, attempt, turns: envelope.num_turns, ms: envelope.duration_ms, cost: envelope.total_cost_usd } }
      } catch (error) {
        errors.push(error.message)
      }
    }
    throw new Error(`judge gave no valid verdict twice: ${errors.join(' / ')}`)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
