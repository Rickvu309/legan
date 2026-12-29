import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { parseArgs } from 'node:util'
import { faults } from './pr-body.mjs'
import { encode } from './proof/png.mjs'
import { markAll } from './proof/shoot.mjs'
import { assetName, folderOf, markdown, noPicture, notMarked, onPictures, picturesOf, publish } from './proof.mjs'

const repository = 'Rickvu309/legan'

function shots(names) {
  const dir = mkdtempSync(join(tmpdir(), 'proof-test-'))
  const files = names.map((name, i) => {
    const file = join(dir, name)
    writeFileSync(file, `image ${i}`)
    return file
  })
  return { files, done: () => rmSync(dir, { recursive: true, force: true }) }
}

function fakeGh(releases) {
  const calls = []
  const gh = args => {
    calls.push(args)
    const [, verb, name] = args
    if (verb === 'view') {
      if (!releases[name]) throw Object.assign(new Error('failed'), { stderr: 'release not found' })
      return JSON.stringify({ assets: releases[name].map(asset => ({ name: asset })) })
    }
    if (verb === 'create') releases[name] = []
    if (verb === 'upload') releases[name].push(...args.slice(3).map(path => path.split('/').pop()))
    return ''
  }
  return { gh, calls }
}

test('a folder names the pull request or the branch', () => {
  assert.equal(folderOf({ pr: '74' }), 'pr-74')
  assert.equal(folderOf({ branch: 'minhquanvu3902/leg-12-center labels' }), 'branch-minhquanvu3902-leg-12-center-labels')
  assert.throws(() => folderOf({ pr: 'abc' }), /pull request number/)
  assert.throws(() => folderOf({ branch: '' }), /no branch name/)
})

test('an asset name carries the content hash, so a new screenshot never overwrites an old link', () => {
  const one = assetName({ folder: 'pr-1', file: '/x/Board before.PNG', bytes: Buffer.from('a') })
  assert.match(one, /^pr-1-Board-before-[0-9a-f]{10}\.png$/)
  assert.notEqual(one, assetName({ folder: 'pr-1', file: '/x/Board before.PNG', bytes: Buffer.from('b') }))
})

test('publish creates the release once and uploads only what it lacks', () => {
  const { files, done } = shots(['before.png', 'after.png'])
  try {
    const releases = {}
    const first = fakeGh(releases)
    const urls = publish({ files, folder: 'pr-9', repository, gh: first.gh })
    assert.deepEqual(first.calls.map(args => args[1]), ['view', 'create', 'upload'])
    assert.match(urls[0], /^https:\/\/github\.com\/Rickvu309\/legan\/releases\/download\/proof\/pr-9-before-[0-9a-f]{10}\.png$/)
    const again = fakeGh(releases)
    assert.deepEqual(publish({ files, folder: 'pr-9', repository, gh: again.gh }), urls)
    assert.deepEqual(again.calls.map(args => args[1]), ['view'])
  } finally {
    done()
  }
})

test('a full release rolls over to the next one', () => {
  const { files, done } = shots(['after.png'])
  try {
    const releases = { proof: Array.from({ length: 1000 }, (_, i) => `old-${i}.png`) }
    const { gh } = fakeGh(releases)
    const [url] = publish({ files, folder: 'pr-9', repository, gh })
    assert.match(url, /\/releases\/download\/proof-2\/pr-9-after-/)
    assert.equal(releases['proof-2'].length, 1)
  } finally {
    done()
  }
})

test('publish refuses files that are not images', () => {
  assert.throws(() => publish({ files: ['/x/notes.txt'], folder: 'pr-1', repository, gh: () => '' }), /not an image/)
  assert.throws(() => publish({ files: [], folder: 'pr-1', repository, gh: () => '' }), /Nothing to publish/)
})

test('pairs print the annotated picture, the Before | After table, lone images below it, then the measured lines', () => {
  const pair = { label: 'board-branch', before: '/x/board-main.png', after: '/x/board-branch.png', marked: 'board-branch-marked.png', identical: false, difference: '1.00% of pixels differ (4 of 20x20), 1 area differs: x 0 to 1, y 0 to 1' }
  const text = markdown([pair], ['/x/menu.png'], new Map([[pair.before, 'u1'], [pair.after, 'u2'], [pair.marked, 'u3'], ['/x/menu.png', 'u4']]))
  assert.equal(text, [
    '![Annotated before and after: board-branch](u3)', '',
    '| Before | After |', '| --- | --- |', '| ![Before: board-branch](u1) | ![After: board-branch](u2) |',
    '', '![menu](u4)',
    '', 'Compared by `node ci/proof.mjs`, each pair pixel for pixel:', '', `- board-branch: ${pair.difference}. The annotated picture above the table numbers each note on both sides.`,
  ].join('\n'))
  assert.equal(markdown([], ['/x/a.png'], new Map([['/x/a.png', 'u1']])), '![a](u1)')
})

const argv = (...args) => parseArgs({ args, options: { before: { type: 'string', multiple: true }, after: { type: 'string', multiple: true }, mark: { type: 'string', multiple: true }, pr: { type: 'string' } }, allowPositionals: true, tokens: true }).tokens

test('a pair is a --before then its --after, and a --mark follows the pair it marks', () => {
  assert.deepEqual(picturesOf(argv('--before', 'a.png', '--after', 'b.png', '--mark', 'area 1 = Bold now', 'lone.png', '--before', 'c.png', '--after', 'd.png')), {
    pairs: [{ before: 'a.png', after: 'b.png', marks: [{ role: 'area', name: '1', note: 'Bold now' }] }, { before: 'c.png', after: 'd.png', marks: [] }],
    alone: ['lone.png'],
  })
  assert.throws(() => picturesOf(argv('--before', 'a.png', '--before', 'c.png')), /--before a\.png has no --after/)
  assert.throws(() => picturesOf(argv('--after', 'b.png')), /--after b\.png has no --before/)
  assert.throws(() => picturesOf(argv('--mark', 'area 1 = x', '--before', 'a.png', '--after', 'b.png')), /belongs right after the --after/)
  assert.throws(() => picturesOf(argv('--before', 'a.png')), /has no --after/)
})

function pictures() {
  const dir = mkdtempSync(join(tmpdir(), 'proof-pictures-'))
  const png = (name, dark = () => false) => {
    const data = Buffer.alloc(20 * 20 * 4)
    for (let i = 0; i < 400; i++) data.set(dark(i % 20, Math.floor(i / 20)) ? [0, 0, 0, 255] : [255, 255, 255, 255], i * 4)
    writeFileSync(join(dir, name), encode({ width: 20, height: 20, data }))
    return join(dir, name)
  }
  return { dir, png, done: () => rmSync(dir, { recursive: true, force: true }) }
}

function machine() {
  const out = []
  const err = []
  const { gh, calls } = fakeGh({})
  const run = (cmd, args) => (cmd === 'git' ? 'git@github.com:Rickvu309/legan.git\n' : gh(args))
  return { io: { out: line => out.push(line), err: line => err.push(line) }, run, calls, out, err }
}

test('pictures you took are compared, the pair that differs is marked and published with its marked copy, and the identical one is left out', async () => {
  const { png, done } = pictures()
  const { io, run, calls, out, err } = machine()
  const seen = []
  const draw = async (page, card, file) => {
    seen.push({ title: card.title, sides: card.sides.length, notes: card.callouts.map(callout => callout.note) })
    writeFileSync(file, 'marked')
  }
  const mark = (pairs, folder) => markAll(pairs, folder, { open: async () => ({ close: async () => {} }), draw })
  try {
    const branch = png('branch.png', (x, y) => x < 2 && y < 2)
    const tokens = argv('--before', png('main.png'), '--after', relative(process.cwd(), branch), '--mark', 'area 1 = Bold now', '--before', png('same-main.png'), '--after', png('same-branch.png'), '--pr', '9')
    assert.equal(await onPictures(tokens, io, { pr: '9', run, mark }), 0, err.join('\n'))
    assert.deepEqual(seen, [{ title: 'branch', sides: 2, notes: ['Bold now'] }], 'a picture named by a relative path is found from where proof was run')
    const uploaded = calls.filter(args => args[1] === 'upload').flatMap(args => args.slice(3).map(path => path.split('/').pop()))
    assert.deepEqual(uploaded.map(name => name.replace(/-[0-9a-f]{10}\.png$/, '')), ['pr-9-main', 'pr-9-branch', 'pr-9-branch-marked'])
    assert.ok(out.includes('pair    same-branch: identical, pixel for pixel; left out'))
    assert.ok(out.some(line => line.startsWith('pair    branch: 1.00% of pixels differ (4 of 20x20), 1 area differs: x 0 to 1, y 0 to 1; marked in branch-marked.png')))
    const block = out.at(-1)
    assert.match(block, /^!\[Annotated before and after: branch\]\(https:\/\/github\.com\/Rickvu309\/legan\/releases\/download\/proof\/pr-9-branch-marked-[0-9a-f]{10}\.png\)\n\n\| Before \| After \|/)
    assert.doesNotMatch(block, /same-branch/)
    const body = `**Now:** x.\n**Proof:** y.\n\n## Before / after\n\n${block}\n`
    assert.deepEqual(faults({ body, paths: ['app/src/pages/inbox/Inbox.tsx'], repository: 'Rickvu309/legan', template: '## Before / after\n' }), [], 'what it prints passes the pr-body check')
  } finally {
    done()
  }
})

test('CI pictures are published only when every pair that differs has its marked copy', () => {
  const pair = { label: 'story pages--inbox, light, 1440px', before: 'before-01.png', after: 'after-01.png', identical: false, difference: '1.00% of pixels differ' }
  assert.deepEqual(notMarked([{ ...pair, marked: 'after-01-marked.png' }, { ...pair, identical: true }, { ...pair, before: null }]), [], 'a marked pair, an identical one and an after picture alone pass')
  assert.deepEqual(notMarked([{ ...pair, markedError: 'mark button Send: the after picture shows no button named "Send"' }]), ['Not marked: story pages--inbox, light, 1440px: mark button Send: the after picture shows no button named "Send".'])
  assert.deepEqual(notMarked([{ ...pair, label: 'drive, inbox', difference: 'a different size: 800x600 before, 820x600 after' }]), ['Not marked: drive, inbox: a different size: 800x600 before, 820x600 after.'])
})

test('pictures you took are refused when they cannot be marked, before anything is published', async () => {
  const { dir, png, done } = pictures()
  try {
    const sized = machine()
    const tall = join(dir, 'tall.png')
    writeFileSync(tall, encode({ width: 20, height: 24, data: Buffer.alloc(20 * 24 * 4, 255) }))
    assert.equal(await onPictures(argv('--before', png('main.png'), '--after', tall), sized.io, { pr: '9', run: sized.run, mark: async () => {} }), 1)
    assert.match(sized.err.join('\n'), /tall: a different size: 20x20 before, 20x24 after\. Only a pair of the same size can be marked where it differs: .* node ci\/proof\.mjs .*tall\.png$/)
    assert.equal(sized.calls.length, 0)
    const named = machine()
    assert.equal(await onPictures(argv('--before', png('main.png'), '--after', png('b.png', x => x < 1), '--mark', 'button Send = Sends at once'), named.io, { pr: '9', run: named.run }), 2)
    assert.match(named.err.join('\n'), /a picture you took has no page to find a control in/)
    const jpeg = machine()
    writeFileSync(join(dir, 'b.jpg'), 'jpeg')
    assert.equal(await onPictures(argv('--before', png('main.png'), '--after', join(dir, 'b.jpg')), jpeg.io, { pr: '9', run: jpeg.run }), 2)
    assert.match(jpeg.err.join('\n'), /b\.jpg is not a PNG/)
    const broken = machine()
    const failing = async pairs => { for (const pair of pairs) pair.markedError = 'no browser to draw it in: Chrome is not installed' }
    assert.equal(await onPictures(argv('--before', png('main.png'), '--after', png('b.png', x => x < 1)), broken.io, { pr: '9', run: broken.run, mark: failing }), 1)
    assert.match(broken.err.join('\n'), /Could not annotate b: no browser to draw it in: Chrome is not installed/)
    assert.equal(broken.calls.length, 0)
    const quiet = machine()
    const noted = (pairs, folder) => markAll(pairs, folder, { open: async () => assert.fail('a pair with no note opens no browser') })
    assert.equal(await onPictures(argv('--before', png('main.png'), '--after', png('c.png', x => x < 1)), quiet.io, { pr: '9', run: quiet.run, mark: noted }), 1)
    assert.match(quiet.err.join('\n'), /Could not annotate c: no --mark says what changed, and each number on the annotated picture needs your note\. The run numbers one changed area, in picture pixels: 1\. x 0 to 0, y 0 to 19\./, 'a pair that differs is never published with a size for a note')
    assert.equal(quiet.calls.length, 0)
    const twin = machine()
    assert.equal(await onPictures(argv('--before', png('main.png'), '--after', png('b.png', x => x < 1), '--before', png('main.png'), '--after', join(dir, 'b.png')), twin.io, { pr: '9', run: twin.run }), 2)
    assert.match(twin.err.join('\n'), /b\.png and .*b\.png publish under one name, b, so their annotated pictures would clash\. Rename one\./)
    const cased = machine()
    writeFileSync(join(dir, 'b.PNG'), readFileSync(join(dir, 'b.png')))
    assert.equal(await onPictures(argv('--before', png('main.png'), '--after', join(dir, 'b.png'), '--before', png('main.png'), '--after', join(dir, 'b.PNG')), cased.io, { pr: '9', run: cased.run }), 2)
    assert.match(cased.err.join('\n'), /b\.PNG and .*b\.png publish under one name, b/, 'two names that differ only in case or punctuation clash too')
    const odd = machine()
    writeFileSync(join(dir, 'text.png'), 'not a picture')
    assert.equal(await onPictures(argv('--before', png('main.png'), '--after', join(dir, 'text.png')), odd.io, { pr: '9', run: odd.run }), 2)
    assert.match(odd.err.join('\n'), /main\.png and .*text\.png could not be compared: not a PNG file\. Save both as plain 8-bit RGB or RGBA PNG/)
    const same = machine()
    assert.equal(await onPictures(argv('--before', png('main.png'), '--after', png('again.png')), same.io, { pr: '9', run: same.run, mark: async () => assert.fail('nothing to mark') }), 0)
    assert.match(same.out.at(-1), /Every pair is identical, pixel for pixel, so nothing is published/)
    assert.equal(existsSync(dir), true)
  } finally {
    done()
  }
})

test('a target with no picture on either side is named, and one that only main or only the branch has is not', () => {
  const label = 'page docs:/none, light, 1440px'
  assert.deepEqual(noPicture([{ label, before: null, after: null, afterError: 'the build holds no such page' }]), [`No picture on either side: ${label}: the build holds no such page.`])
  assert.deepEqual(noPicture([{ label, before: null, after: 'a.png' }, { label, before: 'b.png', after: null }]), [])
})
