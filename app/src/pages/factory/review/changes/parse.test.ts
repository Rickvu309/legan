import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { env, threadCpuUsage } from 'node:process'
import { dirname, join } from 'node:path'
import type { ChangedFile } from '../../../../../../shared/index.ts'
import { allShown, buildEntries, cutText, FILE_ROWS, totalOf } from './entries.ts'
import { parsePatch, visibleParts, visibleText, type PatchFile, squeezed } from './parse.ts'

type Repo = { write: (path: string, content: string | Uint8Array) => void; path: (name: string) => string; commit: () => void; diff: (...flags: string[]) => string }

function inRepo(run: (repo: Repo) => void) {
  const root = mkdtempSync(join(tmpdir(), 'legan-patch-'))
  const git = (...args: string[]) => execFileSync('git', ['-c', 'core.autocrlf=false', '-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd: root, encoding: 'utf8', env: { PATH: env['PATH'], HOME: root, GIT_CONFIG_NOSYSTEM: '1' } })
  const path = (name: string) => join(root, name)
  try {
    git('init', '-q')
    run({
      path,
      write: (name, content) => { mkdirSync(dirname(path(name)), { recursive: true }); writeFileSync(path(name), content) },
      commit: () => { git('add', '-A'); git('commit', '-qm', 'base', '--allow-empty') },
      diff: (...flags) => { git('add', '-A'); return git('diff', '--cached', '--find-renames', ...flags) },
    })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

const byPath = (files: PatchFile[]) => Object.fromEntries(files.map(file => [file.path, file]))
const texts = (file: PatchFile | undefined) => file!.hunks.flatMap(hunk => hunk.lines.map(line => ({ add: '+', remove: '-', context: ' ' })[line.kind] + line.text))
const simple = (path: string, body = '@@ -1 +1 @@\n-a\n+b\n') => `diff --git a/${path} b/${path}\nindex 111..222 100644\n--- a/${path}\n+++ b/${path}\n${body}`
const changed = (path: string, change: ChangedFile['change'] = 'modified', added: number | null = 1, removed: number | null = 1): ChangedFile => ({ path, change, added, removed })

test('real git: every kind of file change is read with its path, modes and lines', () => inRepo(repo => {
  const long = Array.from({ length: 20 }, (_, i) => `line ${i}`).join('\n') + '\n'
  repo.write('plain.txt', 'one\ntwo\nthree\n')
  repo.write('gone.txt', 'bye\n')
  repo.write('old name.txt', long)
  repo.write('moved.txt', long.replaceAll('line', 'row'))
  repo.write('run.sh', 'echo hi\n')
  repo.write('Tài liệu/Báo cáo quý.md', 'cũ\n')
  repo.write('folder b/x b/file.txt', 'a\n')
  repo.write('picture.png', Uint8Array.of(0, 1, 2, 3))
  repo.commit()
  repo.write('plain.txt', 'one\nTWO\nthree')
  rmSync(repo.path('gone.txt'))
  renameSync(repo.path('old name.txt'), repo.path('new name.txt'))
  repo.write('moved.txt', long.replaceAll('line', 'row').replace('row 3\n', 'row three\n'))
  renameSync(repo.path('moved.txt'), repo.path('đã chuyển.txt'))
  chmodSync(repo.path('run.sh'), 0o755)
  repo.write('Tài liệu/Báo cáo quý.md', 'mới\n')
  repo.write('folder b/x b/file.txt', 'b\n')
  repo.write('picture.png', Uint8Array.of(0, 9, 9, 9))
  repo.write('empty.txt', '')
  repo.write('tab\tand "quote".txt', 'x\n')
  symlinkSync('plain.txt', repo.path('link'))

  for (const flags of [[], ['--binary'], ['--no-prefix'], ['--src-prefix=i/', '--dst-prefix=w/']]) {
    const { files, cut } = parsePatch(repo.diff(...flags))
    const file = byPath(files)
    assert.equal(cut, false)
    assert.deepEqual(files.filter(item => item.broken || item.cut), [])
    assert.deepEqual(Object.keys(file).sort(), ['Tài liệu/Báo cáo quý.md', 'empty.txt', 'folder b/x b/file.txt', 'gone.txt', 'link', 'new name.txt', 'picture.png', 'plain.txt', 'run.sh', 'tab\tand "quote".txt', 'đã chuyển.txt'].sort())
    assert.deepEqual(texts(file['plain.txt']), [' one', '-two', '-three', '+TWO', '+three'])
    assert.equal(file['plain.txt']!.hunks[0]!.lines.at(-1)!.ending, 'none')
    assert.deepEqual([file['gone.txt']!.change, file['empty.txt']!.change, file['new name.txt']!.change], ['deleted', 'added', 'renamed'])
    assert.equal(file['new name.txt']!.from, 'old name.txt')
    assert.equal(file['new name.txt']!.hunks.length, 0)
    assert.deepEqual([file['đã chuyển.txt']!.from, file['đã chuyển.txt']!.added, file['đã chuyển.txt']!.removed], ['moved.txt', 1, 1])
    assert.deepEqual([file['run.sh']!.oldMode, file['run.sh']!.newMode], ['100644', '100755'])
    assert.deepEqual(texts(file['Tài liệu/Báo cáo quý.md']), ['-cũ', '+mới'])
    assert.equal(file['picture.png']!.binary, true)
    assert.equal(file['link']!.newMode, '120000')
  }
}))

test('real git: a file that only the diff names is shown in part when the diff ends inside it', () => inRepo(repo => {
  repo.write('a.txt', 'a\n')
  repo.write('b.txt', 'one\ntwo\n')
  repo.commit()
  repo.write('a.txt', 'A\n')
  repo.write('b.txt', 'ONE\nTWO\n')
  const text = repo.diff()
  const shown = (diff: string, cut: boolean) => buildEntries([], parsePatch(diff, cut), 2).map(entry => [entry.path, entry.shown, entry.notes.length])
  assert.deepEqual(shown(text, false), [['a.txt', 'whole', 0], ['b.txt', 'whole', 0]])
  assert.deepEqual(shown(text.slice(0, text.indexOf('+TWO')), true), [['a.txt', 'whole', 0], ['b.txt', 'part', 1]])
  const said = (diff: string, total: number) => {
    const entries = buildEntries([], parsePatch(diff, true), total)
    return [entries.at(-1)!.notes[0], entries.at(-1)!.cut, cutText(entries, totalOf(entries, [], total))]
  }
  const mayGoOn = 'The diff was cut after this, so this file’s change may go on.'
  const started = 'The diff was cut short, so only the start of this file’s change is shown.'
  assert.deepEqual(said(text, 40), [mayGoOn, false, '2 of 40 files are shown here, the last one maybe not in full.'])
  assert.deepEqual(said(text.slice(0, text.lastIndexOf('diff --git')), 1), [mayGoOn, false, '1 of 1 file is shown here, maybe not in full.'])
  assert.deepEqual(said(text.slice(0, text.indexOf('+TWO')), 40), [started, true, '1 of 40 files is shown in full here.'])
  assert.deepEqual(said(text.slice(0, -2), 40), [started, true, '1 of 40 files is shown in full here.'])
}))

test('real git: content that looks like diff headers stays content', () => inRepo(repo => {
  repo.write('notes.sql', '-- a/old\nkeep\n')
  repo.commit()
  const next = '++ b/new\ndiff --git a/evil b/evil\n@@ -1 +1 @@\nGIT binary patch\nkeep\n'
  repo.write('notes.sql', next)
  const { files } = parsePatch(repo.diff())
  assert.equal(files.length, 1)
  assert.deepEqual(texts(files[0]), ['--- a/old', '+++ b/new', '+diff --git a/evil b/evil', '+@@ -1 +1 @@', '+GIT binary patch', ' keep'])
  assert.deepEqual([files[0]!.added, files[0]!.removed, files[0]!.broken], [4, 1, false])
}))

test('real git: line endings are kept apart from the text', () => inRepo(repo => {
  repo.write('dos.txt', 'one\r\ntwo\r\n')
  repo.commit()
  repo.write('dos.txt', 'one\r\ntwo\n')
  const lines = parsePatch(repo.diff()).files[0]!.hunks[0]!.lines
  assert.deepEqual(lines.map(line => [line.kind, line.text, line.ending]), [['context', 'one', 'crlf'], ['remove', 'two', 'crlf'], ['add', 'two', 'lf']])
  assert.equal(buildEntries([changed('dos.txt')], parsePatch(repo.diff()))[0]!.mixedEndings, true)
}))

test('real git: a patch cut at any byte never throws and never calls a half-shown file whole', () => inRepo(repo => {
  repo.write('a.txt', 'a\n')
  repo.write('b.txt', 'one\ntwo\n')
  repo.write('c d.txt', 'c\n')
  repo.commit()
  repo.write('a.txt', 'A\n')
  repo.write('b.txt', 'one\nTWO\n')
  renameSync(repo.path('c d.txt'), repo.path('é.txt'))
  const text = repo.diff()
  const files = [changed('a.txt'), changed('b.txt'), { ...changed('é.txt', 'renamed', 0, 0), from: 'c d.txt' }]
  const full = buildEntries(files, parsePatch(text))
  assert.deepEqual(full.map(entry => entry.shown), ['whole', 'whole', 'whole'])
  for (let end = 0; end < text.length; end++) {
    const patch = parsePatch(text.slice(0, end), true)
    assert.equal(patch.cut, true)
    const entries = buildEntries(files, patch)
    assert.deepEqual(entries.map(entry => entry.path), files.map(file => file.path), `cut at ${end}`)
    const complete = end >= text.lastIndexOf('diff --git') ? 2 : end >= text.indexOf('diff --git', 1) ? 1 : 0
    assert.ok(entries.slice(0, complete).every(entry => entry.shown === 'whole'), `cut at ${end}`)
    for (const [i, entry] of entries.entries()) {
      if (entry.shown === 'whole') {
        assert.deepEqual(entry.hunks, full[i]!.hunks, `cut at ${end}`)
        continue
      }
      assert.match(entry.notes.join(' '), /cut short/, `cut at ${end}`)
    }
  }
}))

test('real git: a file that becomes a link shows both of its parts under one name', () => inRepo(repo => {
  repo.write('config', 'x\n')
  repo.commit()
  rmSync(repo.path('config'))
  symlinkSync('/etc/hosts', repo.path('config'))
  const entries = buildEntries([changed('config')], parsePatch(repo.diff()))
  assert.equal(entries.length, 1)
  assert.equal(entries[0]!.hunks.length, 2)
  assert.match(entries[0]!.notes.join(' '), /symbolic link/)
}))

test('quoted paths decode octal bytes, escapes and raw UTF-8', () => {
  const header = String.raw`diff --git "a/B\303\241o c\303\241o/\t\"x\"\\.md" "b/B\303\241o c\303\241o/\t\"x\"\\.md"`
  assert.equal(parsePatch(`${header}\nold mode 100644\nnew mode 100755\n`).files[0]!.path, 'Báo cáo/\t"x"\\.md')
  assert.equal(parsePatch('diff --git "a/đơn \\"1\\".txt" "b/đơn \\"1\\".txt"\ndeleted file mode 100644\n').files[0]!.path, 'đơn "1".txt')
  assert.equal(parsePatch('diff --git a/plain.txt "b/m\\303\\241y.txt"\nsimilarity index 100%\nrename from plain.txt\nrename to "m\\303\\241y.txt"\n').files[0]!.path, 'máy.txt')
})

test('quoted paths keep raw surrogate pairs, escaped bytes and long UTF-8 fragments together', () => {
  for (const word of ['製品', '製品'.repeat(1000), 'éa中a'.repeat(500)]) {
    const name = String.raw`📁/${word}\303\251\t\360\237\223\204.txt`
    const text = `diff --git "a/${name}" "b/${name}"\n`
    assert.equal(parsePatch(text).files[0]!.path, `📁/${word}é\t📄.txt`)
  }
})

test('a combined or malformed diff is marked as not fully read', () => {
  const combined = 'diff --cc src/a.ts\nindex 1,2..3\n--- a/src/a.ts\n+++ b/src/a.ts\n@@@ -1,1 -1,1 +1,1 @@@\n- a\n -b\n++c\n'
  const short = simple('a.txt', '@@ -1,5 +1,5 @@\n-a\n+b\n') + simple('b.txt')
  const extra = simple('a.txt', '@@ -1 +1 @@\n-a\n+b\n+hidden\n')
  const junk = simple('a.txt', '@@ nonsense @@\n+x\n')
  for (const text of [combined, short, extra, junk]) assert.equal(parsePatch(text).files[0]!.broken, true, text)
  assert.equal(parsePatch(combined).files[0]!.path, 'src/a.ts')
  assert.equal(parsePatch(short).files[1]!.broken, false)
  assert.match(buildEntries([changed('a.txt')], parsePatch(extra))[0]!.notes.join(' '), /couldn’t be read/)
})

test('running text keeps its lines, and still writes out every other hidden character; a name or a command doesn’t', () => {
  const text = 'One\n\ttwo\u200B\nthree\r'
  assert.deepEqual(visibleParts(text, { lines: true }), [{ text: 'One\n\ttwo', hidden: false }, { text: '\\u200B', hidden: true }, { text: '\nthree', hidden: false }, { text: '\\r', hidden: true }])
  assert.deepEqual(visibleParts('a\nb', { lines: true }), [{ text: 'a\nb', hidden: false }])
  assert.equal(visibleText('a\nb'), 'a\\x0Ab')
})

test('hidden characters are written out, ordinary text and emoji are not', () => {
  assert.equal(visibleText('if (admin\u202E\u2066) {'), 'if (admin\\u202E\\u2066) {')
  assert.equal(visibleText('a\u200Bb\x1B[31m\u{E0041}\uFEFF\r'), 'a\\u200Bb\\x1B[31m\\u{E0041}\\uFEFF\\r')
  assert.equal(visibleText('x\uFE00\uFE0F\uD800'), 'x\\uFE00\\uFE0F\\uD800')
  for (const text of ['\tTiếng Việt đầy đủ', 'e\u0323\u0302', '❤️ 👩🏽‍💻 1️⃣', 'مرحبا שלום', '王秀英']) assert.equal(visibleText(text), text)
})

test('the reported files decide the list, and the diff can only add a warning', () => {
  const patch = parsePatch(simple('a.txt') + simple('secret.txt'))
  const entries = buildEntries([changed('a.txt', 'modified', 5, 2), changed('missing.txt')], patch)
  assert.deepEqual(entries.map(entry => [entry.path, entry.added, entry.shown]), [['a.txt', 5, 'part'], ['missing.txt', 1, 'none'], ['secret.txt', 1, 'whole']])
  assert.match(entries[0]!.notes[0]!, /reported \+5 −2, but this diff has \+1 −1/)
  assert.match(entries[1]!.notes[0]!, /no text for this file/)
  assert.match(entries[2]!.notes[0]!, /didn’t list this file/)
})

test('the review says that all changes are shown only when every changed file is there', () => {
  const patch = parsePatch(simple('a.txt') + simple('b.txt'))
  const shown = (left: number, listed = ['a.txt']) => {
    const files = listed.map(path => changed(path))
    const entries = buildEntries(files, patch, left)
    const total = totalOf(entries, files, left)
    return [total, allShown(patch, entries, total)]
  }
  assert.deepEqual([shown(1), shown(2), shown(0, ['a.txt', 'b.txt'])], [[2, true], [3, false], [2, true]])
})

test('files that were left out of the list come from the diff, without a warning', () => {
  const patch = parsePatch(simple('a.txt') + simple('b.txt'))
  const [listed, left] = buildEntries([changed('a.txt')], patch, 1)
  assert.deepEqual([listed!.whole, left!.path, left!.whole, left!.notes], [true, 'b.txt', true, []])
  assert.equal(buildEntries([changed('a.txt')], patch)[1]!.whole, false)
})

test('names from Object.prototype are ordinary paths', () => {
  const entries = buildEntries([changed('__proto__'), changed('constructor')], parsePatch(simple('__proto__') + simple('constructor')))
  assert.deepEqual(entries.map(entry => entry.shown), ['whole', 'whole'])
})

const STEP = 8
const MOST = 30
const TICK_MS = 5
const ROUNDS = 3

const cpuMs = (work: () => unknown): number => {
  const began = threadCpuUsage()
  work()
  const { user, system } = threadCpuUsage(began)
  return (user + system) / 1000
}

function growsLinearly(name: string, full: number, make: (size: number) => string, work: (text: string) => unknown) {
  for (const size of [full / STEP ** 2, full / STEP, full]) {
    const [less, more] = [make(Math.floor(size / STEP)), make(Math.floor(size))]
    let small = Infinity, large = Infinity, round = 0
    const times = () => Math.round(large / Math.max(small, TICK_MS))
    do {
      large = Math.min(large, cpuMs(() => work(more)))
      for (let again = 0; again < 3; again++) small = Math.min(small, cpuMs(() => work(less)))
    } while (times() > MOST && times() < 2 * MOST && ++round < ROUNDS)
    assert.ok(times() <= MOST, `${name}: ${STEP} times the text took ${times()} times the work, at ${more.length} characters`)
  }
}

test('hostile input finishes in linear time', () => {
  const attacks: Record<string, (many: number) => string> = {
    'only newlines': many => '\n'.repeat(many * 4),
    'only headers': many => 'diff --git a/x b/x\n'.repeat(many),
    'only hunks': many => simple('a', '@@ -1,9999999999 +1,9999999999 @@\n'.repeat(many)),
    'header of spaces': many => 'diff --git ' + ' b/'.repeat(many * 2) + '\n',
    'open quote': many => 'diff --git "' + '\\303'.repeat(many) + '\n' + '--- "' + '\\'.repeat(many) + '\n',
    'quotes': many => 'diff --git ' + '" "'.repeat(many) + '\n',
    'at signs': many => simple('a', '@@ -' + '1'.repeat(many * 4) + '\n' + '@'.repeat(many * 4) + '\n'),
    'one long line': many => simple('a', '@@ -0,0 +1 @@\n+' + 'x'.repeat(many * 10) + '\n'),
    'no newline markers': many => simple('a', '@@ -1 +1 @@\n-a\n+b\n' + '\\ No newline at end of file\n'.repeat(many)),
    'bidi': many => simple('a', '@@ -0,0 +1 @@\n+' + '\u202E'.repeat(many) + '\n'),
  }
  for (const [name, make] of Object.entries(attacks)) growsLinearly(name, 400_000, make, text => buildEntries([changed('a')], parsePatch(text)))
})

test('random damage never throws', () => {
  const base = simple('a.txt') + simple('b c.txt', '@@ -1,2 +1,2 @@ fn\n x\r\n-a\n+b\n\\ No newline at end of file\n') + 'diff --git a/p.png b/p.png\nBinary files a/p.png and b/p.png differ\n'
  const bits = ['\n', '@@ -1 +1 @@\n', 'diff --git ', '"', '\\', '\0', '\u202E', '+', '-', 'rename to ', '\r\n', '\uD800']
  let seed = 7
  const random = (limit: number) => (seed = (seed * 48271) % 2147483647) % limit
  for (let round = 0; round < 5_000; round++) {
    const at = random(base.length), to = at + random(20)
    const text = base.slice(0, at) + bits[random(bits.length)] + base.slice(to)
    const patch = parsePatch(text, random(2) === 0)
    for (const file of patch.files) for (const hunk of file.hunks) for (const line of hunk.lines) assert.ok(!line.text.includes('\n'))
    buildEntries([changed('a.txt'), changed('b c.txt'), changed('p.png', 'modified', null, null)], patch)
  }
})

test('a truncated patch marks its last file as cut even when the cut falls between lines', () => {
  const { files, cut } = parsePatch(simple('a.txt') + simple('b.txt'), true)
  assert.deepEqual([cut, files.map(file => file.cut)], [true, [false, true]])
})

test('code pushed away by a long run of spaces is brought back, and a long line is still cut', () => {
  assert.deepEqual(squeezed(`ok${' '.repeat(300)};evil()`, 500), { parts: ['ok', 300, ';evil()'], more: false })
  assert.deepEqual(squeezed(`${'\t'.repeat(30)}${'\u00a0'.repeat(40)}x`, 500), { parts: [70, 'x'], more: false })
  assert.deepEqual(squeezed(`${' '.repeat(12)}return 1${' '.repeat(200)}`, 500).parts.length, 1)
  assert.equal(squeezed('x'.repeat(600), 500).more, true)
  assert.deepEqual(squeezed('', 500), { parts: [], more: false })
  assert.ok(cpuMs(() => {
    squeezed(' '.repeat(2_000_000), 500)
    squeezed(`${' '.repeat(2_000_000)}x`, 500)
  }) < 1000)
})

const hunks = (n: number, lines: number) => Array.from({ length: n }, (_, i) => `@@ -${i + 1},0 +${i + 1},${lines} @@\n${'+x\n'.repeat(lines)}`).join('')
const of = (path: string, body: string) => `diff --git a/${path} b/${path}\nindex 1..2 100644\n--- a/${path}\n+++ b/${path}\n${body}`

test('a file too long to draw shows its start and says what is missing, and empty hunks count as rows', () => {
  const [long] = buildEntries([{ path: 'long.txt', change: 'modified', added: FILE_ROWS * 2, removed: 0 }], parsePatch(of('long.txt', hunks(1, FILE_ROWS * 2))))
  assert.deepEqual([long!.lines, long!.shown, long!.whole], [FILE_ROWS - 1, 'part', false])
  assert.match(long!.notes[0]!, /^Only the first 50,000 rows .* 50,001 more are on the computer\.$/)
  const [empty] = buildEntries([{ path: 'empty.txt', change: 'modified', added: 0, removed: 0 }], parsePatch(of('empty.txt', hunks(200_000, 0))))
  assert.ok(empty!.hunks.length <= FILE_ROWS && !empty!.whole)
})

test('a file listed many times is drawn once, and is not taken as whole', () => {
  const file = { path: 'a.txt', change: 'modified' as const, added: 1, removed: 0 }
  const began = performance.now()
  const entries = buildEntries(Array.from({ length: 10_000 }, () => file), parsePatch(of('a.txt', hunks(1, 1)).repeat(20_000)))
  assert.ok(performance.now() - began < 5000)
  assert.deepEqual([entries.length, entries[0]!.whole], [1, false])
  assert.match(entries[0]!.notes[0]!, /listed this file 10,000 times/)
})

test('only a file that is listed once and shown to its end is whole', () => {
  const patch = parsePatch(of('a.txt', hunks(1, 1)) + 'diff --git a/b.sh b/b.sh\nindex 1..2 100644\nBinary files a/b.sh and b/b.sh differ\n')
  const list = (added: number | null) => buildEntries([{ path: 'a.txt', change: 'modified', added: 1, removed: 0 }, { path: 'b.sh', change: 'modified', added, removed: added }], patch).map(entry => entry.whole)
  assert.deepEqual([list(null), list(3)], [[true, true], [true, false]])
})
