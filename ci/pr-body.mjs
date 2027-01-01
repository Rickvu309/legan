import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { pathToFileURL } from 'node:url'
import { LimitError, ask, eventPull, limitLine, pullText } from './ask-github.mjs'
import { changedSince, mergeBase } from './diff.mjs'
import { reportLaneFailure } from './fail-artifacts.mjs'

const root = resolve(import.meta.dirname, '..')
const TEMPLATE = join(root, '.github/pull_request_template.md')
const MIN_REASON = 12

const testFile = /\.(test|spec)\.[cm]?[jt]sx?$/
const shownInApp = /\.(jsx|tsx|css|html|mdx|svg|png|webp)$/

export function seen(path) {
  if (testFile.test(path)) return false
  if (path.startsWith('site/src/')) return true
  if (path.startsWith('app/src/') || path.startsWith('app/.storybook/')) return shownInApp.test(path)
  return false
}

export function templateLines(template) {
  return template.split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith('#'))
}

function bodyLines(body) {
  let fenced = false
  return String(body ?? '').split(/\r?\n/).map((text, at) => {
    const fence = /^\s*(```|~~~)/.test(text)
    const code = fenced || fence
    if (fence) fenced = !fenced
    return { number: at + 1, text, code }
  })
}

function sectionLines(body, title) {
  const lines = bodyLines(body)
  const heading = new RegExp(`^#{1,6}\\s*${title.replace(/[ /]+/g, '\\s*/?\\s*')}\\s*$`, 'i')
  const start = lines.findIndex(line => heading.test(line.text.trim()))
  if (start === -1) return undefined
  const level = lines[start].text.trim().match(/^#+/)[0].length
  const end = lines.findIndex((line, at) => at > start && new RegExp(`^#{1,${level}}\\s`).test(line.text.trim()))
  return lines.slice(start + 1, end === -1 ? undefined : end)
}

export function section(body, title) {
  return sectionLines(body, title)?.map(line => line.text).join('\n').trim()
}

export function noVisibleChange(text) {
  return text.split('\n').map(line => line.trim().match(/^No visible change:\s*(.+)$/)?.[1]?.trim())
    .find(reason => reason !== undefined && reason.length >= MIN_REASON)
}

const escaped = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const pinnedSource = repository => `https://github\\.com/${escaped(repository)}/blob/[0-9a-f]{40}/proof/(?:[A-Za-z0-9._-]+/)+`

export function images(text, repository) {
  const released = new RegExp(`!\\[[^\\]]*\\]\\(https://github\\.com/${escaped(repository)}/releases/download/proof(-\\d+)?/[^)\\s]+\\)`, 'gi')
  const kept = new RegExp(`!\\[[^\\]]*\\]\\(${pinnedSource(repository)}[^)\\s/]+-[0-9a-f]{10}\\.(?:png|jpe?g|gif|webp)\\?raw=true\\)`, 'gi')
  const dropped = /(!\[[^\]]*\]\(|<img\b[^>]*\bsrc=["'])https:\/\/github\.com\/user-attachments\/assets\/[0-9a-f-]{36}\b/gi
  return (text.match(released)?.length ?? 0) + (text.match(kept)?.length ?? 0) + (text.match(dropped)?.length ?? 0)
}

const PROOF_FILE = /^[A-Za-z0-9._-]+-[0-9a-f]{10}\.(png|jpe?g|gif|webp)$/
const HASHED = /^(.+)-([0-9a-f]{10})\.(png|jpe?g|gif|webp)$/
const shown = /!\[[^\]]*\]\(([^)]*)\)|<img\b[^>]*\bsrc=["']([^"']+)["']/gi
const MARK_HOW = 'Publish the pair with node ci/proof.mjs: --ci --story <story id> --mark \'<role> <name> = <note>\' [--route <path> --mark …] --pr <n> takes both on CI, and --before <main.png> --after <branch.png> --mark \'area <n> = <note>\' takes two PNG pictures of the same size. Either one draws an annotated picture, the before and the after cropped to what each --mark names with a red number at the same spot on both and your notes under them, and prints it above the table.'
const picture = /!\[[^\]]*\]\(([^)]*)\)/g
const proofRoot = repository => new RegExp(`^(?:https://github\\.com/${escaped(repository)}/releases/download/proof(-\\d+)?/|${pinnedSource(repository)})`, 'i')
const nameOf = (address, root) => address.replace(root, '').replace(/\?raw=true$/, '')
const addressOf = inside => inside.trim().replace(/\s+"[^"]*"$/, '')
const PASTE = 'Paste the line node ci/proof.mjs printed, and do not write a picture address by hand.'

export function unmarkedPairs(lines, repository) {
  const root = proofRoot(repository)
  const named = address => {
    if (!root.test(address)) return null
    const found = nameOf(address, root).match(HASHED)
    return found ? { stem: found[1], hash: found[2] } : null
  }
  const addresses = text => [...text.matchAll(shown)].map(([, inside, src]) => (src ?? addressOf(inside)).trim())
  const prose = lines.filter(line => !line.code)
  const stems = new Set(prose.flatMap(line => addresses(line.text).map(address => named(address)?.stem).filter(Boolean)))
  const found = []
  for (const { number, text } of prose) {
    if (!/^\s*\|/.test(text)) continue
    const pictures = addresses(text)
    if (pictures.length < 2) continue
    const before = named(pictures[0])
    const after = named(pictures.at(-1))
    if (!before || !after) found.push(`Line ${number} shows a before and an after that node ci/proof.mjs did not publish, so nothing annotates what changed. ${MARK_HOW}`)
    else if (before.hash !== after.hash && !stems.has(`${after.stem}-marked`)) found.push(`Line ${number} shows a before and an after with no annotated picture of what changed. ${MARK_HOW}`)
  }
  return found
}

export function proofLinks(body, repository) {
  const root = proofRoot(repository)
  const links = bodyLines(body).filter(line => !line.code)
    .flatMap(line => [...line.text.matchAll(picture)].map(([, inside]) => addressOf(inside)))
    .filter(address => root.test(address) && PROOF_FILE.test(nameOf(address, root)))
  return [...new Set(links)]
}

export async function missing(links, { fetch = globalThis.fetch, timeout = 8000 } = {}) {
  const answers = await Promise.all(links.map(async link => {
    try {
      const answer = await fetch(link, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(timeout) })
      return answer.status === 404 ? link : null
    } catch {
      return null
    }
  }))
  return answers.filter(Boolean).map(link => `The picture ${link} answers 404: the proof release holds no such file, so GitHub draws nothing. ${PASTE}`)
}

const aiTool = /\b(claude|anthropic|openai|chatgpt|codex|copilot|gemini|cursor|devin|aider)\b/i
const creditTrailer = /^co-authored-by:(.*)$/i
const creditLine = /^\W*generated (with|by)\b.*\b(claude|anthropic|openai|chatgpt|codex|copilot|gemini|cursor|devin|aider)\b/i

export function aiCredits(text) {
  return String(text ?? '').split(/\r?\n/).map(line => line.trim()).filter(line => {
    const trailer = line.match(creditTrailer)
    return trailer ? aiTool.test(trailer[1]) : creditLine.test(line)
  })
}

const SQUASH = 'land squashes the branch anyway, so fold it into one commit without those lines and under a person’s name (git config user.name shows the one it gets): git reset --soft $(git merge-base origin/main HEAD), git commit -m "<type(scope): subject>", then git push --force-with-lease. Turn the credit off where those commits were made (Claude Code: "attribution": {"commit": "", "pr": ""} in its settings).'

const namedCredits = ({ author, committer }) => Object.entries({ Author: author, Committer: committer }).filter(([, name]) => aiTool.test(name ?? '')).map(([role, name]) => `${role}: ${name}`)

export function commitFaults(commits) {
  const credited = commits.map(commit => ({ oid: commit.oid, lines: [...aiCredits(commit.message), ...namedCredits(commit)] })).filter(commit => commit.lines.length)
  if (!credited.length) return []
  const named = credited.slice(0, 5).map(({ oid, lines }) => `${oid.slice(0, 8)} ("${lines[0].slice(0, 70)}")`).join(', ')
  const more = credited.length > 5 ? ` and ${credited.length - 5} more` : ''
  return [`${credited.length === 1 ? '1 commit on this branch credits' : `${credited.length} commits on this branch credit`} an AI tool: ${named}${more}. Commits in this repository are authored by the owner alone, and squashing copies these lines into main and turns such an author into a co-author line. ${SQUASH}`]
}

export function parseLog(log) {
  return log.split('\x01').map(entry => entry.replace(/^\s+/, '')).filter(Boolean).map(entry => {
    const [oid, author, committer, message = ''] = entry.split('\x00')
    return { oid, author, committer, message }
  })
}

export function branchCommits(root, base, head = 'HEAD') {
  return parseLog(execFileSync('git', ['log', '--format=%H%x00%an%x00%cn%x00%B%x01', `${base}..${head}`], { cwd: root, encoding: 'utf8' }))
}

const localPath = /(^|[\s`'"(<[=:])((\/home\/|\/Users\/|\/tmp\/|file:\/\/)[^\s`'")\]>]*)/
const localImage = /!\[[^\]]*\]\((?!https:\/\/)([^)\s]+)/
const placeholder = /\b(TODO|TBD|FIXME)\b|LEG-<n>|<n>/

export function faults({ body, paths = [], repository, template = readFileSync(TEMPLATE, 'utf8') }) {
  const found = []
  const lines = bodyLines(body)
  const sentences = new Set(templateLines(template))
  const prose = lines.filter(line => !line.code)
  const spoken = prose.filter(line => {
    const text = line.text.trim()
    return text && !(text.startsWith('<!--') && text.endsWith('-->'))
  })
  const first = spoken[0]?.text.trim() ?? ''

  const plain = first.startsWith('**Now:**') && prose.some(line => line.text.trim().startsWith('**Proof:**'))
  const page = spoken.slice(0, 4).some(line => line.text.trim().startsWith('**Result.**'))
  for (const line of aiCredits(prose.map(line => line.text).join('\n')))
    found.push(`The body credits an AI tool: "${line.slice(0, 80)}". Pull requests in this repository are authored by the owner alone. Delete the line.`)

  if (!plain && !page)
    found.push('The body opens with neither lead. Open it with a **Now:** line (what is true after this change) and a **Proof:** line (what you ran and saw), or with the show-legan page and its **Result.** line.')

  for (const { number, text } of prose) {
    const line = text.trim()
    const held = line.replace(/`[^`]*`/g, '').match(placeholder)
    if (sentences.has(line)) found.push(`Line ${number} still holds the template's sentence "${line.slice(0, 60)}${line.length > 60 ? '…' : ''}". Write what it asks for, or delete it.`)
    else if (held) found.push(`Line ${number} still holds a placeholder: ${held[0]}. Replace it, or delete the line.`)
    const image = line.match(localImage)
    const path = line.match(localPath)
    if (image) found.push(`Line ${number} shows an image from ${image[1]}, which no reviewer can open. Publish it with node ci/proof.mjs and paste the line it prints.`)
    else if (path) found.push(`Line ${number} names the local path ${path[2]}, which no reviewer can open. Publish the file with node ci/proof.mjs, or say what it showed.`)
    for (const [, inside] of text.matchAll(picture)) {
      const address = addressOf(inside)
      const name = nameOf(address, proofRoot(repository))
      if (!address.startsWith('https://')) continue
      if (/\s/.test(address)) found.push(`Line ${number} shows an image whose address holds a space, so GitHub draws nothing: ${address.slice(0, 120)}. ${PASTE}`)
      else if (name !== address && !PROOF_FILE.test(name)) found.push(`Line ${number} shows an image from the proof release under a name proof gives no file: ${name.slice(0, 120)}. A proof file name holds only letters, digits, dots and dashes and ends in ten characters of its content hash. ${PASTE}`)
    }
  }

  const shown = [...new Set(paths.filter(seen))]
  const named = `${shown.slice(0, 3).join(', ')}${shown.length > 3 ? ` and ${shown.length - 3} more` : ''}`
  const pairLines = sectionLines(body, 'Before / after')
  const pair = pairLines?.map(line => line.text).join('\n').trim()
  const pictures = pair === undefined ? 0 : images(pair, repository)
  if (pairLines) found.push(...unmarkedPairs(pairLines, repository))
  const said = pair !== undefined && noVisibleChange(pair)
  if (pair === undefined) {
    found.push('The body has no ## Before / after section. Show what a person sees on main and on this branch, or write the line "No visible change: <what changed instead>" under it.')
  } else if (shown.length && !said && pictures === 0) {
    found.push(`This changes what a person sees (${named}), and ## Before / after has no screenshots. Let CI take both and fill the section: node ci/proof.mjs --ci --story <story id> --mark '<role> <name> = <what changed>' [--route <path> --mark …] --pr <n>. It writes the "No visible change:" line itself when every pair is identical. With pictures you already took on main and on this branch, run node ci/proof.mjs --before <main.png> --after <branch.png> --mark 'area <n> = <what changed>' and paste what it prints.`)
  } else if (shown.length && !said && pictures === 1) {
    found.push(`This changes what a person sees (${named}), and ## Before / after has one screenshot. Let CI take the same state on main and on this branch: node ci/proof.mjs --ci --story <story id> --mark '<role> <name> = <what changed>' [--route <path> --mark …] --pr <n>, or with your own pair, node ci/proof.mjs --before <main.png> --after <branch.png> --mark 'area <n> = <what changed>'.`)
  } else if (!said && pictures === 0 && (!pair || /^No visible change:/im.test(pair))) {
    found.push(`## Before / after says too little. Write the line "No visible change: <what changed instead>", with a reason of at least ${MIN_REASON} characters.`)
  }
  return found
}

export function repositoryOf(remote) {
  const found = remote.trim().match(/github\.com[:/]([^/\s]+)\/([^/\s]+?)(\.git)?\/?$/)
  if (!found) throw new Error(`origin is not a GitHub repository: ${remote.trim()}`)
  return `${found[1]}/${found[2]}`
}

export function mergedCommits(root, head) {
  const git = (args, timeout) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout }).trim()
  try {
    if (!head || git(['rev-parse', '--verify', '--quiet', 'HEAD^2']) !== head) return null
    if (git(['rev-parse', '--is-shallow-repository']) === 'true') git(['fetch', '--quiet', '--no-tags', '--unshallow', '--filter=tree:0', 'origin', 'HEAD', head], 60_000)
    if (git(['rev-parse', '--is-shallow-repository']) === 'true') return null
    return branchCommits(root, 'HEAD^1', 'HEAD^2')
  } catch {
    return null
  }
}

async function listedCommits(repository, pr) {
  const listed = await ask(['--paginate', `repos/${repository}/pulls/${pr}/commits`, '--jq', '.[] | [.sha, .commit.author.name, .commit.committer.name, .commit.message] | @json'], { what: "the pull request's list of commits" })
  return listed.split('\n').filter(Boolean).map(line => {
    const [oid, author, committer, message] = JSON.parse(line)
    return { oid, author, committer, message }
  })
}

async function main() {
  const { values: { pr }, positionals: [file, ...extra] } = parseArgs({ options: { pr: { type: 'string' } }, allowPositionals: true })
  if (extra.length || Boolean(pr) === Boolean(file) || (pr && !/^\d+$/.test(pr))) {
    console.error('Usage: node ci/pr-body.mjs <body.md> | --pr <number>')
    process.exit(2)
  }
  const run = (cmd, args) => execFileSync(cmd, args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  const body = pr ? await pullText(pr, 'body') : readFileSync(file, 'utf8')
  const repository = repositoryOf(run('git', ['remote', 'get-url', 'origin']))
  const paths = changedSince(root, mergeBase(root)).map(change => change.path)
  const found = faults({ body, paths, repository })
  const commits = pr
    ? mergedCommits(root, eventPull(pr)?.head.sha) ?? await listedCommits(repository, pr)
    : branchCommits(root, mergeBase(root))
  found.push(...commitFaults(commits))
  found.push(...await missing(proofLinks(body, repository)))
  if (found.length) {
    console.log(found.map(fault => `- ${fault}`).join('\n'))
    const fix = pr ? ` Fix it with node ci/dev.mjs pull edit ${pr} --body-file <file>, then gh run rerun <run-id>.` : ''
    console.log(`${found.length} fault${found.length === 1 ? '' : 's'} in the pull request body. The template is .github/pull_request_template.md.${fix}`)
    reportLaneFailure('pr-body', [{ name: 'pr-body', cmd: 'node ci/pr-body.mjs', output: found.join('\n') }])
    process.exit(1)
  }
  const shown = paths.filter(seen).length
  console.log(`The pull request body is complete${shown ? `, with a Before / after for ${shown} file${shown === 1 ? '' : 's'} a person sees` : ''}.`)
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await main()
  } catch (error) {
    if (!(error instanceof LimitError)) throw error
    console.log(limitLine(error))
    reportLaneFailure('pr-body', [{ name: 'GitHub limit', cmd: 'node ci/pr-body.mjs', output: error.message }])
    process.exit(1)
  }
}
