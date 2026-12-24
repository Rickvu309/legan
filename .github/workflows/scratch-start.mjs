import { spawn, spawnSync } from 'node:child_process'
const ask = pid => {
  const at = performance.now()
  const out = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `([DateTimeOffset](Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}').CreationDate).ToUnixTimeMilliseconds()`], { encoding: 'utf8' })
  return { created: Number(out.stdout), ms: Math.round(performance.now() - at) }
}
const gaps = []
for (let i = 0; i < 12; i++) {
  const child = spawn(process.execPath, ['-e', 'console.log(Math.floor(performance.timeOrigin)); setInterval(() => {}, 1000)'], { stdio: ['ignore', 'pipe', 'inherit'] })
  const own = Number(await new Promise(ok => child.stdout.once('data', ok)))
  const { created, ms } = ask(child.pid)
  gaps.push({ gap: own - created, ms })
  child.kill()
}
console.log('own start minus creation, and the time of the call, in ms:', JSON.stringify(gaps))
const service = spawnSync('powershell.exe', ['-NoProfile', '-Command', "(Get-CimInstance Win32_Service -Filter \"Name='EventLog'\").ProcessId"], { encoding: 'utf8' }).stdout.trim()
console.log('a system service:', JSON.stringify(ask(service)))
