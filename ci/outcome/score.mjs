import { existsSync, readFileSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { extname, join, resolve } from 'node:path'
import { deterministicScore, extract, plainText, runChecks } from './checks.mjs'
import { writeWhole } from './ledger.mjs'
import { checkClaims } from './claims.mjs'
import { render } from './render.mjs'
import { SCORER, allDone, judgeArtifact } from './rubric.mjs'

const VI = /[\u0102\u0103\u0110\u0111\u01A0\u01A1\u01AF\u01B0\u1EA0-\u1EF9]/g

export const longDate = date => date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Ho_Chi_Minh' })
const guessLang = text => (text.match(VI)?.length ?? 0) > text.length / 200 ? 'vi' : 'en'
const kindOf = file => extname(file).toLowerCase() === '.pptx' ? 'deck' : 'report'

export async function scoreArtifact({ file, kind = kindOf(file), task = null, outDir, judge = true, judgeModel = 'opus', readings = 3, claims = false, today = longDate(new Date()), ledger = null, reuse = false, lang = task?.lang }) {
  const started = Date.now()
  const absolute = resolve(file)
  const kept = join(outDir, 'score.json')
  if (reuse && existsSync(kept)) {
    const earlier = JSON.parse(readFileSync(kept, 'utf8'))
    if (earlier.scorer === SCORER) return earlier
  }
  await mkdir(outDir, { recursive: true })
  const rendered = await render(absolute, outDir)
  const rough = await extract(absolute, { kind, lang: lang ?? 'en', pages: rendered.layout })
  const model = { ...rough, lang: lang ?? guessLang(plainText(rough)), facts: task?.facts ?? [] }
  const checks = runChecks(model)
  const deterministic = deterministicScore(checks)
  const checked = Date.now()
  const [rubric, claimed] = await allDone([
    judge ? judgeArtifact({ pages: rendered.pages, kind, lang: model.lang, task, text: plainText(model), model: judgeModel, readings, ledger }) : null,
    judge && claims ? checkClaims({ kind, task, text: plainText(model, { links: true }), model: judgeModel, today, ledger }) : null,
  ])
  const blend = r => Math.round(10 * (0.4 * deterministic + 0.6 * r)) / 10
  const score = rubric ? blend(rubric.score) : deterministic
  const result = {
    scorer: SCORER, file: absolute, kind, lang: model.lang,
    pages: rendered.pages,
    checks, deterministic, rubric, claims: claimed, score, readings: rubric ? rubric.readings.map(blend) : [score],
    ms: { ...rendered.ms, checks: checked - started - rendered.ms.pdf - rendered.ms.png, judge: Date.now() - checked, total: Date.now() - started },
  }
  writeWhole(kept, JSON.stringify(result, null, 2))
  return result
}
