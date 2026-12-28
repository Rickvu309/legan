export function watchChild(child, command, seen = () => ({})) {
  let text = ''
  let result
  let failure
  const failed = error => { failure = error }
  child.once('error', failed)
  child.stdin?.once('error', failed)
  for (const stream of [child.stdout, child.stderr]) {
    stream?.once('error', failed)
    stream?.on('data', chunk => { text += chunk })
  }
  child.once('close', (code, signal) => { result = { code, signal, text } })
  const stopped = () => child.exitCode !== null || child.signalCode !== null
  const wait = async (what, ready, impossible = () => false) => {
    const deadline = performance.now() + 30_000
    for (;;) {
      const early = ready && (stopped() || impossible(text))
      if (!failure && !early && (ready ? ready(text) : result)) return result
      if (failure || early || performance.now() >= deadline) {
        const why = failure ? 'Command failed' : early ? 'Work ended' : 'Timed out'
        const state = { code: child.exitCode, signal: child.signalCode, text, ...seen() }
        throw new Error(`${why} waiting for ${command} to ${what}. Saw: ${JSON.stringify(state)}`, { cause: failure })
      }
      await new Promise(resolve => setTimeout(resolve, 20))
    }
  }
  return { child, wait, get ended() { return wait('close') } }
}
