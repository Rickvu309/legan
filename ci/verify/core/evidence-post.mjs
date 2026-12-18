import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { folderOf, publish } from '../../proof.mjs'
import { repositoryOf } from '../../pr-body.mjs'
import { picturesOf, readEvidence, renderProof, verdictOf } from './evidence.mjs'
import { scanText } from './evidence-check.mjs'

export const MARKER = '<!-- legan-verify-evidence -->'
const BODY_LIMIT = 65_000

function pictures({ files, pr, gh }) {
  const unique = [...new Set(files)]
  if (!unique.length) return new Map()
  const repository = repositoryOf(gh(['repo', 'view', '--json', 'url', '--jq', '.url']))
  const urls = publish({ files: unique, folder: folderOf({ pr }), repository, gh })
  return new Map(unique.map((file, at) => [file, urls[at]]))
}

export function commentBody(models, urls) {
  const parts = models.map(model => renderProof(model, {
    heading: models.length > 1 ? `### ${model.name}` : null,
    image: (file, dir) => urls.get(join(dir, file)) ?? file,
  }))
  const verdicts = models.map(m => verdictOf(m.steps).verdict)
  const overall = verdicts.every(v => v === 'passed') ? 'passed' : verdicts.includes('failed') ? 'failed' : 'undecided'
  const title = `## Verify evidence: ${overall}`
  return [MARKER, title, '', ...parts.flatMap(p => [p, ''])].join('\n').trim() + '\n'
}

export function postEvidence({ dirs, pr, gh }) {
  if (!/^\d+$/.test(String(pr ?? ''))) throw new Error(`--pr takes a pull request number, not ${pr}`)
  const models = dirs.map(readEvidence)
  const urls = pictures({ files: models.flatMap(picturesOf), pr: String(pr), gh })
  const body = commentBody(models, urls)
  const leaks = scanText(body)
  if (leaks.length) throw new Error(`the comment would hold ${leaks.map(l => `${l.what} on line ${l.line}`).join('; ')}; nothing was posted`)
  if (body.length > BODY_LIMIT) throw new Error(`the comment is ${body.length} characters, over GitHub's limit; post fewer folders at once`)
  const me = gh(['api', 'user', '--jq', '.login']).trim()
  const mine = gh(['api', '--paginate', `repos/{owner}/{repo}/issues/${pr}/comments`, '--jq', '.[] | {id, login: .user.login, body}'])
    .split('\n').filter(Boolean).map(line => JSON.parse(line))
    .filter(c => c.login === me && c.body.startsWith(MARKER))
  const scratch = mkdtempSync(join(tmpdir(), 'legan-evidence-'))
  try {
    const input = join(scratch, 'body.json')
    writeFileSync(input, JSON.stringify({ body }))
    const url = mine.length
      ? gh(['api', '-X', 'PATCH', `repos/{owner}/{repo}/issues/comments/${mine.at(-1).id}`, '--input', input, '--jq', '.html_url']).trim()
      : gh(['api', '-X', 'POST', `repos/{owner}/{repo}/issues/${pr}/comments`, '--input', input, '--jq', '.html_url']).trim()
    const verdicts = models.map(m => ({ folder: m.name, commit: m.meta?.tree?.commit?.slice(0, 7) ?? null, where: m.meta?.where ?? null, ...verdictOf(m.steps) }))
    const said = verdicts.map(v => `${v.passed} of ${v.total} steps passed${v.where ? ` on a ${v.where === 'live' ? 'live site' : 'local stack'}` : ''}${v.commit ? ` at \`${v.commit}\`` : ''}`).join('; ')
    return { url, updated: mine.length > 0, pictures: urls.size, verdicts, proofLine: `**Proof:** ${said}. Evidence: ${url}` }
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}
