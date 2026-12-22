import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { allDone, ask, copySources } from './rubric.mjs'

export const KINDS = {
  wrong: 'a source file, or the arithmetic from it, shows the statement is false or leaves out something that reverses its conclusion',
  contradictory: 'another passage of the same work says something that cannot also be true',
  unsupported: 'stated as fact, but no source file carries it, the work cites nothing for it, and the work does not mark it as an estimate, assumption or proposal',
}
export const FINDERS = 3
const EFFORT = 'high'
const CLAIM_CAP = 0.9

const flat = text => text.normalize('NFC').toLowerCase().replace(/[“”„]/g, '"').replace(/[’‘]/g, "'").replace(/[–—]/g, '-').replace(/\[cites [^\]]*\]/g, '').replace(/[*_`|]/g, ' ').replace(/\s+/g, ' ').trim()

export function carries(text, quote) {
  const parts = quote.split(/\s*(?:…|\.{3})\s*/).map(flat).filter(p => p.length > 0)
  const whole = flat(text)
  return parts.length > 0 && parts.every(p => whole.includes(p.replace(/^["'.\s]+|["'.\s]+$/g, '')))
}

const text = value => typeof value === 'string' && value.trim() !== ''

function parse(reply) {
  const start = reply.indexOf('{'), end = reply.lastIndexOf('}')
  if (start < 0 || end < start) throw new Error('the reply has no JSON object')
  return JSON.parse(reply.slice(start, end + 1))
}

export function readFindings(reply, sourceNames) {
  const { read, checked, claims } = parse(reply)
  const unread = sourceNames.filter(name => !Array.isArray(read) || !read.includes(name))
  if (unread.length) throw new Error(`a finder did not read ${unread.join(', ')}`)
  if (!Number.isInteger(checked) || checked < 1) throw new Error('a finder checked no statement')
  if (!Array.isArray(claims)) throw new Error('a finder gave no claims list')
  for (const c of claims) if (!Object.hasOwn(KINDS, c?.kind) || !text(c.quote) || !text(c.why) || (c.kind !== 'unsupported' && !text(c.evidence))) throw new Error('a finder left a claim half filled')
  return claims
}

export function readVerdicts(reply, count) {
  const { verdicts } = parse(reply)
  if (!Array.isArray(verdicts)) throw new Error('the verifier gave no verdicts')
  const byNumber = new Map(verdicts.map(v => [v?.n, v]))
  if (verdicts.length !== count || byNumber.size !== count) throw new Error(`the verifier gave ${verdicts.length} verdicts on ${count} claims`)
  for (let n = 1; n <= count; n++) if (typeof byNumber.get(n)?.upheld !== 'boolean') throw new Error(`the verifier gave no verdict on claim ${n}`)
  for (const v of verdicts.filter(v => v.upheld)) {
    const seen = new Set()
    for (let at = v; at.same_as !== null && at.same_as !== undefined; at = byNumber.get(at.same_as)) {
      if (seen.has(at.n) || !byNumber.get(at.same_as)?.upheld) throw new Error(`claim ${v.n} repeats claim ${at.same_as}, which does not stand`)
      seen.add(at.n)
    }
  }
  return verdicts
}

export function grounded(findings, { text, sources }) {
  return findings.filter(f => {
    if (!carries(text, f.quote)) return false
    if (f.kind === 'unsupported') return true
    if (f.kind === 'contradictory') return carries(text, f.evidence) && flat(f.evidence) !== flat(f.quote)
    return Object.values(sources).some(s => carries(s, f.evidence))
  })
}

const frame = ({ kind, task, text, sourceNames, today }) => {
  const step = task?.steps?.find(s => s.kind === kind)
  return [
    `The work is a ${kind === 'deck' ? 'slide deck' : 'report'} written on ${today} from the source files in the current folder: ${sourceNames.join(', ')}.`,
    `What the person asked for: ${step?.message ?? 'not given.'}`,
    '',
    'First read every source file with the Read tool.',
    '',
  ].concat(['The text of the work, as the reader sees it. "[cites x]" marks a sentence that links to an outside page; you cannot open it, so take a cited outside fact as supported.', '<work>', text, '</work>', ''])
}

export function findPrompt(input) {
  return [
    'You check facts and reasoning for a demanding partner. List the claims in this work that are wrong, contradictory or unsupported. Ignore style, layout, tone, length and missing topics.',
    '',
    ...frame(input),
    'Go through the work sentence by sentence and table by table. Check:',
    '- every number against its source, and every derived number by doing the arithmetic again;',
    '- every conclusion: does it follow from the terms and figures in the sources, or does another term or figure in them undo it? Read what a term means in practice, for example what a preference, a deposit, a deadline or a cap does to the claim;',
    '- every pair of passages that speak about the same thing: conditions and their exceptions, summary and body, table and text;',
    '- every total, remainder, shortage or surplus: write out which items in the sources count toward it by the sources’ own definition, and see whether the work left one out;',
    '- every range, "mainly", "only", "closest" and "all": does the work’s own evidence support the word?',
    '',
    ...Object.entries(KINDS).map(([k, v]) => `- "${k}": ${v}.`),
    '',
    'Report only what a careful reader would call a mistake after checking. Correct rounding, a labelled assumption, and an opinion or proposal are not mistakes.',
    'Reply with only this JSON object. "quote" is copied word for word from the work. "evidence" is copied word for word from a source file, or from the other passage of the work when contradictory, or empty when unsupported. "why" says in one or two sentences what is wrong and what would be right.',
    '"read" names every source file you read, as listed above. "checked" is how many statements you checked. "claims" is an empty list only when every one of them held.',
    '{"read":[],"checked":0,"claims":[{"kind":"wrong","quote":"","evidence":"","file":"","why":""}]}',
  ].join('\n')
}

export function verifyPrompt(input, findings) {
  return [
    'Reviewers say this work holds the mistakes listed below. Some of them are wrong about that. Try to refute each one before you accept it.',
    '',
    ...frame(input),
    'Listed mistakes:',
    ...findings.map((f, i) => `${i + 1}. [${f.kind}] "${f.quote}"\n   Evidence: ${f.evidence ? `"${f.evidence}"` : 'none in the sources'}\n   Reason given: ${f.why}`),
    '',
    'For each one read the whole passage around it, read the source again and redo the arithmetic. Set "upheld" to true only when both hold:',
    '- it is truly wrong, contradictory or unsupported: the work does not already say the missing point, mark it as an assumption or estimate, or cite it, and the evidence means what the reviewer says;',
    '- it matters: the reader would take away a false number, a false reason or a wrong idea of the terms, risk or timing. Harmless rounding, loose wording and quibbles do not matter.',
    'When two items name the same mistake, uphold the clearest and give the others its number in "same_as".',
    'Reply with only this JSON object, one entry per item: {"verdicts":[{"n":1,"upheld":true,"same_as":null,"why":"one sentence"}]}',
  ].join('\n')
}

export function settle(findings, verdicts) {
  const byNumber = new Map(verdicts.map(v => [v.n, v]))
  return findings.filter((f, i) => byNumber.get(i + 1).upheld && (byNumber.get(i + 1).same_as ?? null) === null)
}

export async function checkClaims({ kind, task, text, model = 'opus', today, finders = FINDERS, ledger = null }) {
  const dir = await mkdtemp(join(tmpdir(), 'claims-'))
  try {
    const sourceNames = await copySources(task, dir)
    if (!sourceNames.length) return null
    const sources = Object.fromEntries(await Promise.all(sourceNames.map(async n => [n, await readFile(join(dir, n), 'utf8')])))
    const input = { kind, task, text, sourceNames, today }
    let cost = 0
    const get = async (prompt, reader) => {
      for (let attempt = 1; ; attempt++) {
        const envelope = await ask(prompt, { cwd: dir, model, effort: EFFORT, cap: CLAIM_CAP, ledger })
        cost += envelope.total_cost_usd ?? 0
        try {
          return reader(envelope.result ?? '')
        } catch (error) {
          if (attempt === 2) throw error
        }
      }
    }
    try {
      const found = (await allDone(Array.from({ length: finders }, () => get(findPrompt(input), reply => readFindings(reply, sourceNames))))).flat()
      const candidates = grounded(found, { text, sources })
      if (found.length && !candidates.length) throw new Error('no quote the finders gave is in the work or its sources')
      const claims = candidates.length ? settle(candidates, await get(verifyPrompt(input, candidates), reply => readVerdicts(reply, candidates.length))) : []
      return { complete: true, count: claims.length, claims, found: found.length, grounded: candidates.length, cost }
    } catch (error) {
      return { complete: false, why: error.message, claims: [], cost }
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
