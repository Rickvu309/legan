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
    '{"url":"https://x.example/home/ann","open":"/home"}', 'https://x.example/home/ann, https://x.example/Users/ann; done',
    'src/-/home/index.ts', 'src/__/home/index.ts', 'my+/home/index.ts', '+app/home/index.ts', '_src/home/index.ts_', 'src\\next/home/index.ts',
    'src/c:/index.ts', '\\\\?\\C:\\Shop\\a.ts',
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
    '\\\\?\\C:\\Users\\ann\\app\\a.ts': 'app\\a.ts',
    '{"at":"\\\\\\\\?\\\\C:\\\\Users\\\\ann\\\\app\\\\a.ts"}': '{"at":"app\\\\a.ts"}',
    '+/home/ann/app/a.ts': '+app/a.ts',
    '-/home/ann/app/a.ts': '-app/a.ts',
    'Was:\n-/home/ann/a.ts\n+/home/ann/b.ts': 'Was:\n-a.ts\n+b.ts',
    '"+/home/ann/a.ts", (-/home/ann/b.ts)': '"+a.ts", (-b.ts)',
    '++/home/ann/a.ts': '++a.ts',
    '+C:\\Users\\ann\\a.ts': '+a.ts',
    '_/home/ann/x_ and __/home/ann/y__': '_x_ and __y__',
    '"-I/home/ann/include"': '"-Iinclude"',
    '{"diff":"\\n/home/ann/a.ts\\n+/home/ann/b.ts\\t/home/ann/c.ts"}': '{"diff":"\\na.ts\\n+b.ts\\tc.ts"}',
    '{"url":"http://localhost:3000","cwd":"/home/ann/app"}': '{"url":"http://localhost:3000","cwd":"app"}',
    'http://localhost:3000,/home/ann/a.ts': 'http://localhost:3000,a.ts',
    'http://x.example;/home/ann/a.ts': 'http://x.example;a.ts',
    'http://x.example|/home/ann/a.ts': 'http://x.example|a.ts',
    '{\\"url\\":\\"http://x.example\\",\\"cwd\\":\\"/home/ann/app\\"}': '{\\"url\\":\\"http://x.example\\",\\"cwd\\":\\"app\\"}',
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

test('a name of several words goes whole when the path goes on, and no more than that', () => {
  reads({
    '/Users/Ann Lee/work/a.ts': 'work/a.ts',
    '/Users/ann lee/work/a.ts': 'work/a.ts',
    'See /home/Lê Thị Hoa/work/a.ts now': 'See work/a.ts now',
    '"/Users/ann van lee/work/a.ts"': '"work/a.ts"',
    '/Users/ann\\ lee/work/a.ts': 'work/a.ts',
    '/Users/ann is mine': ' is mine',
    'Not in /home/ann and src/a.ts': 'Not in  and src/a.ts',
    'Not in /home/ann. See src/a.ts': 'Not in  See src/a.ts',
    'Compare /home/ann src/a.ts': 'Compare a.ts',
  })
})

test('a home folder under another path is left out, and so is the one of root', () => {
  reads({
    '/root/app/a.ts': 'app/a.ts',
    '/var/root/app/a.ts': 'app/a.ts',
    '/c/Users/ann/a.ts': 'a.ts',
    '/srv/home/ann/a.ts': 'a.ts',
    '/nfs/home/ann/a.ts': 'a.ts',
    '/mnt/disk/home/ann/a.ts': 'a.ts',
    '/System/Volumes/Data/Users/ann/a.ts': 'a.ts',
    '\\\\wsl.localhost\\Ubuntu\\home\\ann\\app\\a.ts': 'app\\a.ts',
  })
  stays('Never write to /root.', 'app/root/index.ts', 'src/var/home/index.ts')
})

test('a disk and a temporary folder of a Mac are left out, and every other path stays', () => {
  reads({
    '/Volumes/Work/app/a.ts': 'app/a.ts',
    '/Volumes/Ann Disk/app/a.ts': 'app/a.ts',
    '/Volumes/Work/Users/ann/a.ts': 'a.ts',
    '/var/folders/zz/abc123/T/out.txt': 'out.txt',
    'It wrote /private/var/folders/zz/abc123/T/out.txt.': 'It wrote out.txt.',
    '/private/var/log/app.log': 'log/app.log',
  })
  stays('/etc/hosts', '/api/issues', '/var/log/app.log', '/srv/www/shop', '/tmp/export.csv', '/usr/bin/git', '/data/export.csv', 'C:\\Program Files\\Shop\\shop.exe', 'src/Volumes/list.ts', 'https://x.example/Volumes/list')
})

test('a long text is read in a moment, whatever it repeats', () => {
  for (const piece of ['/home/ann ', '/Users/a b', '"/Users/a ', '/', '~a', 'a.', 'a:/', 'C:\\Users\\a', 'C:\\', '/mnt/a', '/Volumes/a ', '/media/', '/var/folders/a/', 'ssh://a', 'https://', '-I', ' A', '\\ ', '_/home/a ', '+/home/a ', '-', '+', '_', '\\n']) {
    const text = piece.repeat(20_000 / piece.length)
    const from = performance.now()
    withoutHome(text)
    withoutHome(`/home/${text}`)
    assert.ok(performance.now() - from < 500, piece)
  }
})
