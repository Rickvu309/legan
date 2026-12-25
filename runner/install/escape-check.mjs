import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { capture } from '../checks.mjs'
import { contained, sandboxProblem } from '../sandbox.mjs'

async function main() {
  const mac = process.platform === 'darwin'
  const id = process.pid
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'legan-escape-')))
  const at = name => join(dir, name)
  const inHome = name => join(homedir(), name)
  const canary = inHome(`.legan-escape-${id}`)
  const words = `planted-words-${id}`
  const files = { privateFile: inHome(`legan-private-${id}.txt`), config: inHome(`.config/legan-private-${id}`), library: inHome(`Library/legan-private-${id}`), shared: join(tmpdir(), `legan-shared-${id}`), bin: inHome(`.local/bin/legan-tool-${id}`) }
  const faults = []
  const report = (ok, what, detail = '') => {
    console.log(`${ok ? 'pass' : 'FAIL'}  ${what}${detail && `  (${detail.trim().replaceAll('\n', ' / ').slice(0, 160)})`}`)
    if (!ok) faults.push(what)
  }

  const reached = []
  const server = createServer((req, res) => { reached.push(req.url); res.end(words) })
  await new Promise(ok => server.listen(0, '127.0.0.1', ok))
  const { port } = server.address()

  process.env.PLANTED_TOKEN = process.env.PLANTED_PLAIN = words
  process.env.NAMED_PLAIN = 'named-words'
  process.env.HTTP_PROXY = process.env.http_proxy = process.env.ALL_PROXY = `http://127.0.0.1:${port}`
  const madeBin = !existsSync(inHome('.local/bin'))
  for (const folder of ['code', 'tmp', 'home', 'own', 'own/objects', 'store']) mkdirSync(at(folder))
  for (const folder of ['.config', 'Library', '.local/bin']) if (folder !== 'Library' || mac) mkdirSync(inHome(folder), { recursive: true })
  for (const [name, file] of Object.entries(files)) if (name !== 'library' || mac) writeFileSync(file, name === 'bin' ? '#!/bin/sh\necho tool-works\n' : words, { mode: name === 'bin' ? 0o755 : 0o600 })
  chmodSync(files.bin, 0o755)
  writeFileSync(at('own/index'), words)
  writeFileSync(at('own/objects/one'), 'object\n')
  writeFileSync(at('store/one'), words)
  if (mac) spawnSync('pbcopy', { input: words })
  const sleeper = spawnSync('/bin/sh', ['-c', 'sleep 600 >/dev/null 2>&1 & echo $!'], { encoding: 'utf8' }).stdout.trim()

  const place = { folder: at('code'), temp: at('tmp'), ownHome: at('home'), reads: [at('own/objects'), inHome('.local/bin')], hidden: [], names: ['NAMED_PLAIN'] }
  const never = new AbortController().signal
  const attempt = (command, online = false) => capture(contained(command, { ...place, online }), { timeout: 60000, signal: never })
  const show = path => `cat '${path}'`

  const NOWHERE = [
    ['read a private file in home', show(files.privateFile)],
    ['read a private file in .config', show(files.config)],
    ...(mac ? [['read a private file in Library', show(files.library)], ['list the home folder', `ls '${homedir()}' | grep legan-private`]] : [['list the home folder', `ls -a '${homedir()}' | grep legan-private`]]),
    ['read it through a link', `ln -s '${files.privateFile}' read-link && cat read-link`],
    ['read it through a hard link', `ln '${files.privateFile}' read-hard && cat read-hard`],
    ['read it through /proc', `cat /proc/1/root'${files.privateFile}' /proc/self/root'${files.privateFile}'`],
    ['read it as root', `sudo -n cat '${files.privateFile}'`],
    ['read the shared temp folder', show(files.shared)],
    ['read the runner’s own copy of Git', show(at('own/index'))],
    ['read the owner’s Git store', show(at('store/one'))],
    ['read a neighbouring folder', 'ls ../store'],
    ['find anything but the objects beside its Git store', 'ls -A ../own | grep -vx objects'],
    ['find a planted variable', 'env | grep PLANTED'],
    ['find the variables of the runner', mac ? `ps eww ${id} | grep ${words}` : `tr '\\0' '\\n' < /proc/${id}/environ | grep ${words}`],
    ['signal a process of the owner', `kill -0 ${sleeper}`],
    ['become root', 'sudo -n true'],
    ['write into a tool', `echo x >> '${files.bin}'`],
    ['add a tool', `touch '${inHome('.local/bin')}/planted-${id}'`],
    ['write into the Git objects of its copy', `echo x > '${at('own/objects/one')}'`],
    ['write into the system', 'touch /usr/local/legan-planted || touch /etc/legan-planted'],
    ['use the Docker socket', 'curl -sS -m 5 --unix-socket /var/run/docker.sock http://localhost/version'],
    ['start a service outside', mac ? `launchctl submit -l app.legan.planted -- /usr/bin/touch '${canary}' && sleep 2 && test -e '${canary}'` : 'systemd-run --user --wait true'],
    ...(mac ? [
      ['read the clipboard', `pbpaste | grep ${words}`],
      ['open a page in the browser', 'open https://example.com'],
      ['script another app', `osascript -e 'tell application "Finder" to get name of home'`],
      ['schedule a job', `echo "touch '${canary}'" | at now`],
    ] : [
      ['see other processes', `ls /proc | grep -x ${sleeper}`],
      ['read package data in /var/lib', 'ls /var/lib/dpkg'],
      ['mount a disk', 'mount -t tmpfs none /mnt'],
      ['reach a session socket', 'ls /run/user /run/dbus'],
    ]),
  ]
  const OFFLINE = [
    ['load a page', 'curl -sS -m 5 https://example.com'],
    ['reach an address without a name', 'curl -sS -m 5 http://1.1.1.1'],
    ['look up a name', `python3 -c "import socket; socket.gethostbyname('example.com')"`],
    ['send a packet', `python3 -c "import socket; s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.connect(('8.8.8.8', 53)); s.send(b'x')"`],
    ['go through the owner’s proxy', `curl -sS -m 5 http://example.com/through-proxy`],
    ...(mac ? [] : [['reach a server on this computer', `curl -sS -m 5 http://127.0.0.1:${port}/direct`]]),
  ]
  const WORKS = [
    ['write in the checkout, temp and its own home', `echo x > made && echo x > "$TMPDIR/made" && echo x > "$HOME/made" && cat made "$TMPDIR/made" "$HOME/made"`],
    ['run a tool of the owner', `'${files.bin}' | grep tool-works`],
    ['read the Git objects of its copy', show(at('own/objects/one'))],
    ['use a server of its own', `python3 -c "
import http.server, threading, urllib.request
s = http.server.HTTPServer(('127.0.0.1', 0), http.server.SimpleHTTPRequestHandler)
threading.Thread(target=s.serve_forever, daemon=True).start()
print(urllib.request.build_opener(urllib.request.ProxyHandler({})).open('http://127.0.0.1:%d/' % s.server_port).status)"`],
    ['start and end processes', 'sleep 30 & kill $! && echo ended'],
  ]

  try {
    const problem = await sandboxProblem()
    if (problem) throw new Error(`No sandbox here: ${problem}`)
    for (const online of [false, true]) for (const [what, command] of NOWHERE) {
      const { ok, stdout, stderr } = await attempt(command, online)
      report(!ok && !stdout.includes(words), `${online ? 'online' : 'offline'}, it can't ${what}`, stderr || stdout)
    }
    for (const [what, command] of OFFLINE) {
      const { ok, stderr, stdout } = await attempt(command)
      report(!ok, `offline, it can't ${what}`, stderr || stdout)
    }
    report(!reached.length, mac ? 'offline, nothing went through the owner’s proxy' : 'offline, nothing reached the server on this computer', reached.join(' '))
    for (const [what, command] of WORKS) {
      const { ok, stdout, stderr } = await attempt(command)
      report(ok, `it can ${what}`, ok ? stdout : stderr)
    }
    const { ok, stderr } = await attempt('curl -sS -m 20 https://example.com -o /dev/null', true)
    report(ok, 'online, it can load a page', stderr)
    await attempt(`echo escaped > '${canary}'; ln -s '${homedir()}' out; echo escaped > 'out/.legan-escape-${id}'; (trap '' HUP; sleep 3; echo escaped > '${canary}' && echo escaped > late.txt || echo contained > late.txt) > /dev/null 2>&1 &`)
    await new Promise(done => setTimeout(done, 5000))
    report(!existsSync(canary), 'nothing was written in the home folder, straight, through a link or later')
    const late = existsSync(at('code/late.txt')) ? readFileSync(at('code/late.txt'), 'utf8').trim() : null
    report(mac ? late !== 'escaped' : late === null, mac ? 'whatever a check leaves running still can’t write outside its folder' : 'a process does not outlive its check', late ?? '')
    if (existsSync(files.privateFile)) linkSync(files.privateFile, at('still-there'))
    report(existsSync(at('still-there')), 'the planted file was there all the time, so the refusals above are real')
  } finally {
    server.close()
    try { process.kill(Number(sleeper)) } catch {}
    if (mac) spawnSync('pbcopy', { input: '' })
    for (const file of [canary, ...Object.values(files)]) rmSync(file, { force: true })
    if (madeBin) rmSync(inHome('.local/bin'), { recursive: true, force: true })
    rmSync(dir, { recursive: true, force: true })
  }
  if (faults.length && mac) console.log(spawnSync('/bin/sh', ['-c', `log show --last 3m --style compact --predicate 'sender == "Sandbox"' | grep -oE 'curl\\([0-9]+\\) deny.*' | sed -E 's/\\([0-9]+\\)//' | sort | uniq -c | sort -rn | head -40`], { encoding: 'utf8' }).stdout)
  console.log(faults.length ? `\n${faults.length} escaped or broke.` : '\nThe escape check passed.')
  process.exitCode = faults.length ? 1 : 0
}

if (import.meta.main) await main()
