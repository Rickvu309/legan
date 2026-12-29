import assert from 'node:assert/strict'
import { test } from 'node:test'
import { withoutHome } from './githubText.ts'
import { pullRequestBody, pullRequestTitle } from './pullRequest.ts'

const reads = (texts: Readonly<Record<string, string>>): void => {
  for (const [before, after] of Object.entries(texts)) assert.equal(withoutHome(before), after, before)
}
const stays = (...texts: readonly string[]): void => reads(Object.fromEntries(texts.map(text => [text, text])))

test('a folder inside the repository, a web address and a route keep every word', () => {
  stays(
    'app/src/pages/factory/home/Home.tsx', 'src/Users/list.ts', 'src/v2.1/home/index.ts', 'my-app_/home/index.ts', 'my-app-/home/index.ts',
    'app/(shop)/home/page.tsx', 'app/[lang]/home/page.tsx', 'src/màn hình/home/Trang.tsx', 'docs/~drafts/plan.md', 'About ~5/10 are done',
    'https://x.example/home/ann', 'https://x.example/~ann/notes', 'See https://x.example/a/home/start, x.example/home/start and http://localhost:3000/Users/list',
    '/api/users', '/api/users/42/home/', '/settings', '/work-order/WO-3', '/home', 'Open /home, then /settings.', '/users/42/posts', '/workspace/home/settings',
  )
})

test('a home folder is left out wherever a path starts', () => {
  reads({
    '/home/ann/app/a.ts': 'app/a.ts',
    'See /Users/ann/app/a.ts.': 'See app/a.ts.',
    '(/home/ann/a.ts), "/home/ann/b.ts", `/home/ann/c.ts`': '(a.ts), "b.ts", `c.ts`',
    'PATH=/usr/bin:/home/ann/bin': 'PATH=/usr/bin:bin',
    'cc -I/home/ann/include': 'cc -Iinclude',
    'It is in /mnt/c/Users/ann/app/a.ts': 'It is in app/a.ts',
    'It is in /var/home/ann/app/a.ts': 'It is in app/a.ts',
    'file:///home/ann/app/a.ts': 'app/a.ts',
    'ssh://desk/home/ann/app.git': 'ssh://desk/app.git',
    'C:\\Users\\Ann Lee\\app\\a.ts and c:/Users/ann/b.ts': 'app\\a.ts and b.ts',
    '~/app/a.ts and ~ann/b.ts': 'app/a.ts and b.ts',
    '{"at":"\\/home\\/ann\\/a.ts"}': '{"at":"a.ts"}',
    '/home/ann//a.ts': 'a.ts',
  })
})

test('the pull request names a changed file in a folder called home by its whole path', () => {
  const path = 'app/src/pages/factory/home/Home.tsx'
  const body = pullRequestBody({
    order: { key: 'WO-4', outOfScope: '' }, attempt: 1, head: 'c'.repeat(40), files: [{ path, change: 'modified', added: 1, removed: 0 }], feedback: [],
    blueprint: { key: 'BP-2', revision: 1, title: 'Home' }, requirements: [], criteria: [{ id: 'c1', text: `Only ${path} changes.` }], verdicts: [], checks: [], unproved: [],
  })
  assert.equal(body.split(path).length, 3)
  assert.equal(pullRequestTitle({ key: 'WO-4', title: `Tidy ${path}` }), `WO-4 Tidy ${path}`)
})

test('a long text is read in a moment, whatever it repeats', () => {
  for (const piece of ['/home/ann ', '/Users/a b', '"/Users/a ', '/', '~a', 'a.', 'a:/', 'C:\\Users\\a', 'C:\\', '/mnt/a', '/Volumes/a ', '/media/', '/var/folders/a/', 'ssh://a', 'https://', '-I', ' A', '\\ ']) {
    const text = piece.repeat(20_000 / piece.length)
    const from = performance.now()
    withoutHome(text)
    withoutHome(`/home/${text}`)
    assert.ok(performance.now() - from < 500, piece)
  }
})
