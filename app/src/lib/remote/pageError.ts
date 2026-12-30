const pages = new Set(['home', 'agent', 'automation', 'automations', 'blueprint', 'bot', 'document', 'documents', 'factory', 'feedback', 'inbox', 'initiative', 'initiatives', 'invitation', 'issue', 'issues', 'library', 'members', 'person', 'project', 'projects', 'requirement', 'review', 'reviews', 'router', 'search', 'settings', 'team', 'teams', 'test-case', 'test-run', 'theme', 'view', 'views', 'work', 'work-order', 'workspace', 'other'])

function kindOf(error: unknown) {
  if (!(error instanceof Error)) return 'other'
  if (/dynamically imported module|Importing a module script failed|Unable to preload CSS/i.test(error.message)) return 'load'
  if (error instanceof TypeError) return 'TypeError'
  if (error instanceof RangeError) return 'RangeError'
  if (error instanceof ReferenceError) return 'ReferenceError'
  if (error instanceof SyntaxError) return 'SyntaxError'
  return 'other'
}

function place(error: unknown, assets: string) {
  if (error instanceof Error && typeof error.stack === 'string') {
    const header = Error.prototype.toString.call(error)
    const messageAt = error.stack.indexOf(error.message)
    const start = error.stack.startsWith(header) ? header.length : messageAt < 0 ? 0 : messageAt + error.message.length
    const stack = error.stack.slice(start)
    for (const frame of stack.split('\n')) {
      const url = /^(?:\s*at (?:.* \()?|[^@\s]*@)(https?:\/\/[^\s()]+)\)?$/.exec(frame)?.[1]
      if (!url?.startsWith(assets)) continue
      const found = /^([A-Za-z_][\w-]{0,63}-[\w-]{8}\.js):([1-9]\d{0,7}):([1-9]\d{0,7})$/.exec(url.slice(assets.length))
      if (found && Number(found[2]) <= 10_000_000 && Number(found[3]) <= 10_000_000) {
        return { file: found[1], line: Number(found[2]), column: Number(found[3]) }
      }
    }
  }
  return { file: null, line: null, column: null }
}

export function pageReporter(origin: string, entry: string, send: typeof fetch) {
  const assets = origin + '/assets/app/'
  const build = entry.startsWith(assets) ? /^index-([\w-]{8})\.js$/.exec(entry.slice(assets.length))?.[1] ?? null : null
  const sent = new Set<string>()
  return (error: unknown, path: string, whole: boolean) => {
    if (sent.size >= 3) return
    try {
      const name = path === '/' ? 'home' : path.split('/')[1] ?? ''
      const page = pages.has(name) ? name : 'other'
      const body = JSON.stringify({ page, whole, kind: kindOf(error), build, ...place(error, assets) })
      if (sent.has(body)) return
      sent.add(body)
      void send('/api/needs/page-error', {
        method: 'POST', mode: 'same-origin', redirect: 'error', referrer: '',
        headers: { 'content-type': 'application/json' }, body,
      }).catch(() => {})
    } catch {}
  }
}

let report: ReturnType<typeof pageReporter> | undefined

export function reportPageError(error: unknown, path: string, whole: boolean) {
  report ??= pageReporter(location.origin, document.querySelector<HTMLScriptElement>('script[type="module"][src^="/assets/app/index-"]')?.src ?? '', fetch)
  report(error, path, whole)
}
