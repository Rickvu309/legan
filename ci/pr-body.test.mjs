import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { aiCredits, commitFaults, faults, images, missing, noVisibleChange, parseLog, proofLinks, repositoryOf, section, seen } from './pr-body.mjs'

const repository = 'Rickvu309/legan'
const template = readFileSync(join(import.meta.dirname, '../.github/pull_request_template.md'), 'utf8')
const released = `![Before: board](https://github.com/${repository}/releases/download/proof/branch-x-board-0123456789.png)`
const dropped = '![after](https://github.com/user-attachments/assets/0f3c8a52-1b6e-4d2a-9c7e-5a4b3c2d1e0f)'
const page = ['app/src/design-system/components/SegmentedControl.css']

const body = pair => `**Now:** The List and Board labels sit in the middle of their halves.
**Proof:** Storybook before and after, and node ci/run.mjs changed passed 7 lanes.

## Before / after

${pair}

## What changed

\`.segment\` centers its label.

## Verification

\`node ci/run.mjs changed\` passed.
`

test('the untouched template fails on every sentence it holds', () => {
  const found = faults({ body: template, paths: page, repository, template })
  assert.match(found[0], /\*\*Now:\*\*/)
  assert.ok(found.some(fault => /template's sentence "Show what a person sees/.test(fault)))
  assert.ok(found.some(fault => /template's sentence "Fixes `LEG-<n>`/.test(fault)))
  assert.ok(found.some(fault => /has no screenshots/.test(fault)))
})

test('an HTML comment around the body does not hide the Now and Proof lead', () => {
  const wrapped = `<!-- CURSOR_AGENT_PR_BODY_BEGIN -->\n${body('No visible change: the server answers the same, only faster.')}\n<!-- CURSOR_AGENT_PR_BODY_END -->\n`
  assert.deepEqual(faults({ body: wrapped, paths: ['server/src/app.ts'], repository, template }), [])
})

test('a body in the old Why / What changed form fails on its lead and its missing Before / after', () => {
  const found = faults({ body: '## Why\n\nLabels sat left.\n\n## What changed\n\nCentered.\n\n## Verification\n\nPassed.\n', paths: page, repository, template })
  assert.equal(found.length, 2)
  assert.match(found[0], /neither lead/)
  assert.match(found[1], /no ## Before \/ after section/)
})

test('a change a person sees needs a published picture or a reason', () => {
  assert.match(faults({ body: body('The labels moved to the middle.'), paths: page, repository, template }).join('\n'), /sees \(app\/src\/design-system\/components\/SegmentedControl\.css\), and ## Before \/ after has no screenshots\. Let CI take both and fill the section: node ci\/proof\.mjs --ci/)
  assert.deepEqual(faults({ body: body(`| Before | After |\n| --- | --- |\n| ${released} | ${released} |`), paths: page, repository, template }), [])
  assert.deepEqual(faults({ body: body(`${dropped}\n\n${dropped}`), paths: page, repository, template }), [])
  assert.deepEqual(faults({ body: body('No visible change: only the hover color token was renamed.'), paths: page, repository, template }), [])
})

test('a change a person sees needs both the before and the after screenshot', () => {
  assert.match(faults({ body: body(released), paths: page, repository, template }).join('\n'), /has one screenshot\. Let CI take the same state on main and on this branch: node ci\/proof\.mjs --ci --story/)
  assert.match(faults({ body: body(dropped), paths: page, repository, template }).join('\n'), /has one screenshot/)
  assert.deepEqual(faults({ body: body(`${released}\n\n${dropped}`), paths: page, repository, template }), [])
  assert.deepEqual(faults({ body: body(dropped), paths: ['server/src/app.ts'], repository, template }), [])
})

test('a before and an after that differ need the annotated picture proof draws of them', () => {
  const root = `https://github.com/${repository}/releases/download/proof-2`
  const row = `| ![Before: board](${root}/pr-9-before-01-board-0123456789.png) | ![After: board](${root}/pr-9-after-01-board-abcdef0123.png) |`
  const table = `| Before | After |\n| --- | --- |\n${row}`
  const marked = `![Marked: board](https://github.com/${repository}/releases/download/proof/pr-9-after-01-board-marked-9876543210.png)`
  const found = faults({ body: body(table), paths: page, repository, template })
  assert.equal(found.length, 1)
  assert.match(found[0], /^Line 8 shows a before and an after with no annotated picture of what changed\. Publish the pair with node ci\/proof\.mjs: --ci --story/)
  assert.deepEqual(faults({ body: body(`${table}\n\n${marked}`), paths: page, repository, template }), [], 'the annotated picture is the after name and -marked, from any proof release')
  assert.deepEqual(faults({ body: body(`${table}\n\n${marked}`), repository, template }), [], 'and the rule holds for a change no file says a person sees')
  assert.match(faults({ body: body(`${table}\n\n${marked.replace('board-marked', 'other-marked')}`), paths: page, repository, template }).join('\n'), /no annotated picture/, 'an annotated picture of another pair does not count')
  assert.match(faults({ body: body(`${table}\n\n${marked}`.replace(row, `| ${dropped} | ${dropped.replace('0f3c', '1f3c')} |`)), paths: page, repository, template }).join('\n'), /^Line 8 shows a before and an after that node ci\/proof\.mjs did not publish, so nothing annotates what changed/m)
  assert.match(faults({ body: body(`| <img src="${root}/pr-9-a-0123456789.png"> | <img width="600" src="${root}/pr-9-b-abcdef0123.png"> |`), paths: page, repository, template }).join('\n'), /no annotated picture/, 'an img tag is a picture too')
  assert.deepEqual(faults({ body: body(`${table}\n\n${marked}\n\n\`\`\`\n${row.replace(/board/g, 'menu')}\n\`\`\``), paths: page, repository, template }), [], 'a row in a code block is not a pair')
})

test('a picture from another repository does not count', () => {
  const other = released.replace(repository, 'Rickvu309/AirDesign')
  assert.match(faults({ body: body(`${other}\n${other}`), paths: page, repository, template }).join('\n'), /has no screenshots/)
})

test('a change nobody sees can say before and after in words', () => {
  assert.deepEqual(faults({ body: body('Before: the runner kept its old version. After: it updates itself once idle.'), paths: ['runner/update.mjs'], repository, template }), [])
  assert.deepEqual(faults({ body: body('No visible change: the server answers the same, only faster.'), paths: ['server/src/app.ts'], repository, template }), [])
  assert.match(faults({ body: body(''), paths: ['server/src/app.ts'], repository, template }).join('\n'), /says too little/)
  assert.match(faults({ body: body('No visible change: none'), paths: ['server/src/app.ts'], repository, template }).join('\n'), /says too little/)
})

test('local files and placeholders fail outside code blocks', () => {
  const found = faults({ body: body('No visible change: the server answers the same.\n\n![shot](/tmp/legan/board.png)\n\nSee /home/someone/out.txt.\n\nFixes LEG-<n>\n\nTODO: numbers'), paths: [], repository, template })
  assert.equal(found.length, 4)
  assert.match(found[0], /image from \/tmp\/legan\/board\.png/)
  assert.match(found[1], /local path \/home\/someone\/out\.txt/)
  assert.match(found[2], /placeholder: LEG-<n>/)
  assert.match(found[3], /placeholder: TODO/)
  assert.match(faults({ body: body('No visible change: the server answers the same.\n\nIt rejects `LEG-<n>` and TODO.'), paths: [], repository, template })[0], /placeholder: TODO\./)
  assert.deepEqual(faults({ body: body('No visible change: the server answers the same.\n\n```\n/tmp/legan/log.txt TODO\n```'), paths: [], repository, template }), [])
})

test('a body may open with the show-legan page instead of Now / Proof', () => {
  const page = body('No visible change: the runner keeps the same screens.').replace(/^\*\*Now:\*\*.*\n\*\*Proof:\*\*.*\n/, '**Yes: a new account can connect a computer**\n\n**Result.** Yes, a new account can connect a computer (Passed)\n\n*Can a person connect a computer?*\n')
  assert.deepEqual(faults({ body: page, paths: [], repository, template }), [])
  const buried = page.replace('**Result.**', 'Intro.\n\nMore.\n\nStill more.\n\n**Result.**')
  assert.match(faults({ body: buried, paths: [], repository, template })[0], /neither lead/)
})

test('a person sees the app, Storybook and the site, but not tests or logic', () => {
  for (const path of ['app/src/pages/inbox/Inbox.jsx', 'app/src/design-system/tokens.css', 'app/src/design-system/Button.stories.jsx', 'app/.storybook/PartDocs.jsx', 'app/src/styleguide/Intro.mdx', 'site/src/index.html', 'site/src/landing.js'])
    assert.equal(seen(path), true, path)
  for (const path of ['app/src/lib/route.js', 'app/src/pages/inbox/Inbox.test.jsx', 'site/src/landing.test.mjs', 'server/src/app.ts', 'runner/update.mjs', 'ci/run.mjs', 'README.md'])
    assert.equal(seen(path), false, path)
})

test('a section runs to the next heading of its level or higher', () => {
  const text = '**Now:** x\n\n### Before/after\n\nNo visible change: a long enough reason.\n\n#### Detail\n\nmore\n\n## Verification\n\nok'
  assert.equal(section(text, 'Before / after'), 'No visible change: a long enough reason.\n\n#### Detail\n\nmore')
  assert.equal(noVisibleChange(section(text, 'Before / after')), 'a long enough reason.')
  assert.equal(section('## Why\n\nx', 'Before / after'), undefined)
})

test('images count from the proof release, its rollovers and GitHub uploads', () => {
  assert.equal(images(released, repository), 1)
  assert.equal(images(released.replace('/proof/', '/proof-2/'), repository), 1)
  assert.equal(images(released.replace('/proof/', '/v1.0/'), repository), 0)
  assert.equal(images(`<img width="600" src="${dropped.slice(9, -1)}">`, repository), 1)
  assert.equal(images(`| ${released} | ${released} |\n${dropped}`, repository), 3)
})

test('a picture kept under proof/ at one commit counts, and one on a moving branch or outside proof/ does not', () => {
  const root = `https://github.com/${repository}/blob/${'a'.repeat(40)}`
  const kept = name => `![Board](${root}/proof/leg-9/${name}?raw=true)`
  const before = kept('board-before-0123456789.png')
  const after = kept('board-after-abcdef0123.png')
  const marked = kept('board-after-marked-9876543210.png')
  assert.equal(images(before, repository), 1)
  assert.equal(images(before.replace('a'.repeat(40), 'main'), repository), 0)
  assert.equal(images(before.replace('/proof/', '/app/'), repository), 0)
  assert.equal(images(before.replace(repository, 'someone/else'), repository), 0)
  assert.equal(images(kept('board.png'), repository), 0)
  assert.equal(images(before.replace('?raw=true', ''), repository), 0)
  const pair = `| Before | After |\n| --- | --- |\n| ${before} | ${after} |`
  assert.deepEqual(faults({ body: body(`${marked}\n\n${pair}`), paths: page, repository, template }), [])
  assert.match(faults({ body: body(pair), paths: page, repository, template }).join('\n'), /with no annotated picture of what changed/)
  assert.deepEqual(proofLinks(before, repository), [`${root}/proof/leg-9/board-before-0123456789.png?raw=true`])
})

test('a picture address with a space, or a proof name proof never gives, fails', () => {
  const root = `https://github.com/${repository}/releases/download/proof-3`
  const spaced = `![The pilot table](${root}/pr-9-The pilot table in Present, 1440 px-9ac346961e.png)`
  const encoded = `![The pilot table](${root}/pr-9-The%20pilot%20table%2C%201440%20px-9ac346961e.png)`
  const unhashed = `![Before](${root}/pr-507-before-main-no-pins-no-card.png)`
  const titled = `![Before: board](${root}/branch-x-board-0123456789.png "The board")`
  const words = 'No visible change: only the check of the body changes here.'
  const one = faults({ body: body(`${words}\n\n${spaced}`), repository, template })
  assert.equal(one.length, 1)
  assert.match(one[0], /^Line 8 shows an image whose address holds a space, so GitHub draws nothing: https:.*1440 px-9ac346961e\.png\. Paste the line node ci\/proof\.mjs printed/)
  for (const bad of [encoded, unhashed]) {
    const found = faults({ body: body(`${words}\n\n${bad}`), repository, template })
    assert.equal(found.length, 1)
    assert.match(found[0], /^Line 8 shows an image from the proof release under a name proof gives no file: pr-/)
  }
  assert.deepEqual(faults({ body: body(`${released} ${titled}\n${dropped}`), paths: page, repository, template }), [])
  assert.deepEqual(faults({ body: body(`${words}\n\n\`\`\`\n${spaced}\n\`\`\``), repository, template }), [])
  assert.deepEqual(faults({ body: body(`${words}\n\n![elsewhere](https://example.com/a,b.png)`), repository, template }), [])
})

test('a proof picture that answers 404 fails, and an unreachable GitHub does not', async () => {
  const root = `https://github.com/${repository}/releases/download/proof`
  const text = body(`${released} ![after](${root}/pr-1-gone-aaaaaaaaaa.png)\n${released}\n${dropped}\n![odd](${root}/no hash.png)`)
  const links = proofLinks(text, repository)
  assert.deepEqual(links, [`${root}/branch-x-board-0123456789.png`, `${root}/pr-1-gone-aaaaaaaaaa.png`])
  const asked = []
  const fetch = async (link, options) => {
    asked.push([link, options.method, options.redirect])
    return { status: link.includes('gone') ? 404 : 302 }
  }
  const found = await missing(links, { fetch })
  assert.deepEqual(asked, links.map(link => [link, 'HEAD', 'manual']))
  assert.equal(found.length, 1)
  assert.match(found[0], /^The picture https:.*pr-1-gone-aaaaaaaaaa\.png answers 404: the proof release holds no such file/)
  assert.deepEqual(await missing(links, { fetch: async () => { throw new Error('offline') } }), [])
  assert.deepEqual(await missing(links, { fetch: async () => ({ status: 503 }) }), [])
  assert.deepEqual(await missing([], { fetch }), [])
})

test('the repository comes from either form of origin', () => {
  assert.equal(repositoryOf('https://github.com/Rickvu309/legan.git\n'), repository)
  assert.equal(repositoryOf('git@github.com:Rickvu309/legan.git'), repository)
  assert.throws(() => repositoryOf('https://gitlab.com/a/b'), /not a GitHub repository/)
})

test('an AI co-author trailer or a generated-with line is a credit, and a person or a sentence about Claude Code is not', () => {
  const message = [
    'fix(runs): stream the reply',
    '',
    'The runner reads what Claude Code prints as it goes.',
    '',
    'Co-authored-by: Tuấn Đỗ <tuan@kestrel.example>',
    'Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>',
    'co-authored-by: Codex <codex@openai.com>',
    '🤖 Generated with [Claude Code](https://claude.com/claude-code)',
  ].join('\n')
  assert.deepEqual(aiCredits(message), [
    'Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>',
    'co-authored-by: Codex <codex@openai.com>',
    '🤖 Generated with [Claude Code](https://claude.com/claude-code)',
  ])
  assert.deepEqual(aiCredits('Co-authored-by: Ada <ada@example.com>\nThe docs explain Claude Code and Codex.'), [])
})

test('a body that credits an AI tool fails, unless the line sits in a code block', () => {
  const plain = body('No visible change: the server answers the same, only faster.')
  const credited = `${plain}\n🤖 Generated with [Claude Code](https://claude.com/claude-code)\n`
  assert.match(faults({ body: credited, paths: ['server/src/app.ts'], repository, template }).join('\n'), /credits an AI tool: "🤖 Generated with/)
  const quoted = `${plain}\n\`\`\`\nCo-Authored-By: Claude <noreply@anthropic.com>\n\`\`\`\n`
  assert.deepEqual(faults({ body: quoted, paths: ['server/src/app.ts'], repository, template }), [])
})

test('commits that credit an AI tool fail once, with each commit and the way to fold them', () => {
  const log = 'aaaaaaaa11111111\x00Ada\x00Ada\x00feat(app): one\n\nCo-Authored-By: Claude Code <noreply@anthropic.com>\n\x01\nbbbbbbbb22222222\x00Ada\x00GitHub\x00fix(app): two\n\x01\n'
  const commits = parseLog(log)
  assert.deepEqual(commits.map(commit => commit.oid), ['aaaaaaaa11111111', 'bbbbbbbb22222222'])
  const found = commitFaults(commits)
  assert.equal(found.length, 1)
  assert.match(found[0], /^1 commit on this branch credits an AI tool: aaaaaaaa \("Co-Authored-By: Claude Code/)
  assert.match(found[0], /git reset --soft \$\(git merge-base origin\/main HEAD\)/)
  assert.deepEqual(commitFaults([commits[1]]), [])
})

test('a commit with a clean message fails when an AI tool is its author or its committer', () => {
  const log = [
    'aaaaaaaa11111111\x00Claude\x00Claude\x00feat(app): one\n',
    'bbbbbbbb22222222\x00Ada\x00Cursor Agent\x00fix(app): two\n',
    'cccccccc33333333\x00Ada Lovelace\x00GitHub\x00fix(app): three\n',
  ].join('\x01\n')
  const commits = parseLog(log)
  assert.deepEqual(commits[2], { oid: 'cccccccc33333333', author: 'Ada Lovelace', committer: 'GitHub', message: 'fix(app): three\n' })
  const [fault, ...others] = commitFaults(commits)
  assert.deepEqual(others, [])
  assert.match(fault, /^2 commits on this branch credit an AI tool: aaaaaaaa \("Author: Claude"\), bbbbbbbb \("Committer: Cursor Agent"\)\./)
  assert.match(fault, /under a person’s name/)
  assert.deepEqual(commitFaults([commits[2]]), [])
})
