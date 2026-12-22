import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { readingSd, realClaims, realDifference } from './noise.mjs'
import { scrub } from './nightly.mjs'
import { SCORER } from './rubric.mjs'

const round = n => (n === null || n === undefined ? null : Math.round(n * 10) / 10)
const mean = list => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null)
const cell = n => (n === null || n === undefined ? '–' : String(round(n)))

const spread = score => (score?.readings?.length > 1 ? `${cell(Math.min(...score.readings))} to ${cell(Math.max(...score.readings))}` : '–')

export function claimCounts(scores) {
  const checked = scores.filter(s => s?.claims?.complete)
  if (!checked.length) return null
  const all = checked.flatMap(s => s.claims.claims)
  const unsupported = all.filter(c => c.kind === 'unsupported').length
  return { artefacts: checked.length, mistakes: all.length - unsupported, unsupported }
}

const unfinished = score => Boolean(score?.claims) && !score.claims.complete
const claimCell = score => { if (unfinished(score)) return 'check incomplete'; const c = claimCounts([score]); return c ? `${c.mistakes} + ${c.unsupported}` : '–' }

export function summarize(tasks) {
  const artifacts = tasks.flatMap(t => t.steps.filter(s => !s.unscored).map(s => ({ task: t.task, lang: t.lang, ...s, value: s.score ? s.score.score : 0 })))
  const by = kind => round(mean(artifacts.filter(a => a.kind === kind).map(a => a.value)))
  const sets = artifacts.map(a => a.score?.readings ?? [a.value])
  const count = Math.max(1, ...sets.map(s => s.length))
  const perReading = Array.from({ length: count }, (_, i) => round(mean(sets.map(s => s[Math.min(i, s.length - 1)]))))
  const sd = readingSd(sets)
  return {
    low: Math.min(...perReading),
    high: Math.max(...perReading),
    readings: count,
    real: realDifference(sd, { artefacts: artifacts.length }),
    realPerArtefact: realDifference(sd),
    overall: round(mean(artifacts.map(a => a.value))),
    deterministic: round(mean(artifacts.filter(a => a.score).map(a => a.score.deterministic))),
    rubric: round(mean(artifacts.filter(a => a.score?.rubric).map(a => a.score.rubric.score))),
    report: by('report'),
    deck: by('deck'),
    claims: claimCounts(artifacts.map(a => a.score)),
    claimsUnfinished: artifacts.filter(a => unfinished(a.score)).length,
    delivered: artifacts.filter(a => a.score).length,
    asked: artifacts.length,
  }
}

export function writeReport(outDir, meta, tasks, { history = null } = {}) {
  mkdirSync(outDir, { recursive: true })
  const summary = summarize(tasks)
  const rel = p => relative(outDir, p)
  const lines = [
    `# ${meta.judge === null ? 'Fixed checks alone, not the score' : 'Legan deliverable score'}: ${cell(summary.overall)} / 100 (readings ${cell(summary.low)} to ${cell(summary.high)})`,
    '',
    `- Mode: ${meta.mode}; code ${meta.commit}; agent ${meta.agent ?? 'none'} ${meta.model ?? ''}${meta.engine ? `; ${meta.engine} deck engine` : ''}; judge ${meta.judge ?? 'off'}; scorer ${SCORER}, not comparable with scores from another scorer number`,
    `- Started ${meta.startedAt}, ${meta.minutes ?? '?'} min`,
    `- Delivered ${summary.delivered} of ${summary.asked} artefacts. A missing artefact scores 0.`,
    `- Reports ${cell(summary.report)}, decks ${cell(summary.deck)}; deterministic checks ${cell(summary.deterministic)}, rubric ${cell(summary.rubric)}`,
    `- Each score is the median of ${summary.readings} judge readings, with the lowest and highest beside it.`,
    `- For the same documents, a difference counts as real from ${cell(summary.real)} points overall and ${cell(summary.realPerArtefact)} on one artefact. Score two versions together with "compare".`,
    ...(meta.notes ?? []).map(n => `- ${n}`),
    ...(summary.claims ? [`- **Claims:** ${summary.claims.mistakes} wrong or contradictory and ${summary.claims.unsupported} unsupported over ${summary.claims.artefacts} artefacts. This count is separate from the score; a difference counts as real from ${realClaims(summary.claims.artefacts)}.`] : []),
    ...(summary.claimsUnfinished ? [`- **Claims: check incomplete** on ${summary.claimsUnfinished} artefact${summary.claimsUnfinished === 1 ? '' : 's'}, left out of any count.`] : []),
    '- Score per artefact = 0.4 × deterministic checks + 0.6 × rubric (checks alone when the judge is off).',
    '',
    '| Task | Lang | Artefact | Score | Low to high | Checks | Rubric | Mistakes + unsupported | Failed checks | Run |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  ]
  for (const t of tasks) {
    for (const s of t.steps) {
      const failed = s.score ? s.score.checks.filter(c => !c.pass).map(c => c.id).join(', ') || 'none' : '–'
      const run = s.problem ? `${s.state ?? 'no run'}: ${s.problem.slice(0, 80)}` : [s.state, s.seconds && `${s.seconds}s`].filter(Boolean).join(' ')
      lines.push(`| ${t.task} | ${t.lang} | ${s.kind} | ${s.score ? cell(s.score.score) : '0'} | ${spread(s.score)} | ${cell(s.score?.deterministic)} | ${cell(s.score?.rubric?.score)} | ${claimCell(s.score)} | ${failed} | ${run} |`)
    }
  }
  for (const t of tasks) {
    for (const s of t.steps.filter(x => x.score)) {
      lines.push('', `## ${t.task}: ${s.kind} (${cell(s.score.score)})`, '')
      for (const c of s.score.checks) lines.push(`- ${c.pass ? 'pass' : '**fail**'} ${c.label}${c.pass || !c.detail ? '' : `: ${c.detail}`}`)
      if (s.score.rubric) {
        lines.push('')
        for (const c of s.score.rubric.criteria) lines.push(`- ${c.label}: ${c.score}/5. ${c.why}`)
      }
      if (s.score.claims) {
        lines.push('', unfinished(s.score) ? `Claims: check incomplete (${s.score.claims.why}).` : s.score.claims.claims.length ? 'Claims a reader would be misled by:' : 'No wrong, contradictory or unsupported claim found.')
        for (const c of s.score.claims.claims) lines.push(`- **${c.kind}**: "${c.quote}"${c.evidence ? ` Against: "${c.evidence}"${c.file ? ` (${c.file})` : ''}.` : ''} ${c.why}`)
      }
      lines.push('', ...s.score.pages.slice(0, 12).map((p, i) => `![${t.task} ${s.kind} page ${i + 1}](${rel(p)})`))
    }
  }
  const file = join(outDir, 'report.md')
  writeFileSync(file, scrub(lines.join('\n')) + '\n')
  const strip = s => ({ ...s, score: s.score && { ...s.score, rubric: s.score.rubric && { ...s.score.rubric, raw: undefined } } })
  writeFileSync(join(outDir, 'score.json'), JSON.stringify({ meta: { ...meta, scorer: SCORER }, summary, tasks: tasks.map(t => ({ ...t, steps: t.steps.map(strip) })) }, null, 2))
  if (history) {
    mkdirSync(dirname(history), { recursive: true })
    appendFileSync(history, JSON.stringify({ at: meta.startedAt, mode: meta.mode, commit: meta.commit, model: meta.model, scorer: SCORER, ...summary, tasks: tasks.map(t => ({ task: t.task, steps: t.steps.map(s => ({ kind: s.kind, score: s.score ? round(s.score.score) : 0 })) })), dir: outDir }) + '\n')
  }
  return { file, summary }
}

export function comparison(before, after, { sameDocuments }) {
  const key = (t, s) => `${t.task} ${s.kind}`
  const scored = set => new Map(set.flatMap(t => t.steps.filter(s => !s.unscored).map(s => [key(t, s), s.score ?? null])))
  const [a, b] = [scored(before), scored(after)]
  const names = [...a.keys()].filter(k => b.has(k))
  const sd = readingSd([...a.values(), ...b.values()].filter(Boolean).map(s => s.readings ?? [s.score]))
  const one = realDifference(sd, { sameDocuments })
  const many = list => realDifference(sd, { artefacts: list.length, sameDocuments })
  const rows = names.map(name => {
    const [x, y] = [a.get(name)?.score ?? 0, b.get(name)?.score ?? 0]
    return { name, before: x, after: y, difference: round(y - x), real: Math.abs(y - x) >= one, scores: [a.get(name), b.get(name)] }
  })
  const total = (label, list) => {
    const [x, y] = [mean(list.map(r => r.before)), mean(list.map(r => r.after))]
    return { label, before: round(x), after: round(y), difference: round(y - x), threshold: many(list), real: Math.abs(y - x) >= many(list) }
  }
  const totals = [['Overall', () => true], ['Reports', r => r.name.endsWith(' report')], ['Decks', r => r.name.endsWith(' deck')]]
    .map(([label, keep]) => [label, rows.filter(keep)]).filter(([, list]) => list.length).map(([label, list]) => total(label, list))
  const claims = [names.map(k => a.get(k)), names.map(k => b.get(k))]
  const counted = claims.flat().every(s => s?.claims?.complete) && names.length ? claims.map(claimCounts) : null
  return { rows, totals, one, claims: counted, claimsUnfinished: names.filter((_, i) => claims.some(side => unfinished(side[i]))) }
}

export function writeComparison(outDir, meta, before, after) {
  mkdirSync(outDir, { recursive: true })
  const result = comparison(before, after, meta)
  const sign = n => (n > 0 ? `+${cell(n)}` : cell(n))
  const word = r => (r.real ? (r.difference > 0 ? 'better' : 'worse') : 'within noise')
  const lines = [
    `# Before and after: ${result.totals.map(t => `${t.label.toLowerCase()} ${cell(t.before)} → ${cell(t.after)} (${word(t)})`).join(', ')}`,
    '',
    `- Before: ${meta.before}`,
    `- After: ${meta.after}`,
    `- Scorer ${SCORER}. Both versions scored in one batch by ${meta.judge ?? 'the checks alone'}, median of ${meta.readings} readings each.`,
    `- ${meta.sameDocuments ? 'Both export the same saved documents, so only judge noise counts.' : 'An agent wrote each side separately, so its own run-to-run variation is counted in the noise.'}`,
    ...(meta.notes ?? []).map(n => `- ${n}`),
    '',
    '| | Before | After | Difference | Real from | Result |',
    '| --- | --- | --- | --- | --- | --- |',
    ...result.totals.map(t => `| **${t.label}** | ${cell(t.before)} | ${cell(t.after)} | ${sign(t.difference)} | ${cell(t.threshold)} | ${word(t)} |`),
    ...result.rows.map(r => `| ${r.name} | ${cell(r.before)} (${spread(r.scores[0])}) | ${cell(r.after)} (${spread(r.scores[1])}) | ${sign(r.difference)} | ${cell(result.one)} | ${word(r)} |`),
  ]
  if (result.claims) {
    const [x, y] = result.claims
    const from = realClaims(x.artefacts)
    const say = (p, q) => (Math.abs(q - p) >= from ? (q < p ? 'fewer' : 'more') : 'within noise')
    lines.push('', '| Claims | Before | After | Real from | Result |', '| --- | --- | --- | --- | --- |', `| Wrong or contradictory | ${x.mistakes} | ${y.mistakes} | ${from} | ${say(x.mistakes, y.mistakes)} |`, `| Unsupported | ${x.unsupported} | ${y.unsupported} | ${from} | ${say(x.unsupported, y.unsupported)} |`)
    for (const r of result.rows) lines.push(`| ${r.name} | ${claimCell(r.scores[0])} | ${claimCell(r.scores[1])} | | |`)
  }
  if (result.claimsUnfinished.length) lines.push('', `**Claims: check incomplete** on ${result.claimsUnfinished.join(', ')}, so the counts are not compared.`)
  const file = join(outDir, 'report.md')
  const text = scrub(lines.join('\n'))
  writeFileSync(file, text + '\n')
  writeFileSync(join(outDir, 'compare.json'), JSON.stringify({ meta, totals: result.totals, claims: result.claims, rows: result.rows.map(({ scores, ...r }) => r) }, null, 2))
  return { file, text, result }
}
