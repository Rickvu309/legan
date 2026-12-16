// Run inside the preview document. The channel remembers earlier events, including
// failures during play. Forcing an extra mount can replace a focused element mid-test.
async function readPreview({ id, type, timeout, settle }) {
  if (new URLSearchParams(location.search).get('id') !== id) return null
  const event = type === 'docs' ? 'docsRendered' : 'storyRendered'
  const deadline = Date.now() + timeout
  const last = name => window.__STORYBOOK_ADDONS_CHANNEL__?.last(name)?.[0]
  const failure = () => {
    const thrown = last('storyThrewException')
    const error = last('storyErrored')
    const play = last('playFunctionThrewException')
    if (thrown) return { error: String(thrown.message || thrown) }
    if (error) return { error: [error.title, error.description].filter(Boolean).join(' ') || 'Story errored' }
    if (play) return { play: String(play.message || play) }
  }
  while (last(event) !== id) {
    const failed = failure()
    if (failed) return failed
    if (Date.now() > deadline) return { timeout: true }
    await new Promise(ok => setTimeout(ok, 25))
  }
  if (settle) await new Promise(ok => setTimeout(ok, settle))
  await new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)))
  const failed = failure()
  if (failed) return failed
  if (type === 'story' && !document.getElementById('storybook-root')?.firstElementChild) {
    return { error: 'Empty story' }
  }
  const centered = document.querySelector('.sb-main-centered #storybook-root')
  if (type === 'story' && centered && centered.clientWidth < centered.parentElement.clientWidth - 1) {
    return { error: 'Centered story collapsed to its content width' }
  }
  if (type === 'docs') {
    const docs = document.getElementById('storybook-docs')
    if (!docs?.innerText.trim()) return { error: 'Empty documentation page' }
    const links = [...docs.querySelectorAll('a[href]')].map(a => new URL(a.href).searchParams.get('path'))
      .filter(path => /^\/(story|docs)\//.test(path)).map(path => path.split('/')[2])
    if (/\|\s*:?-{3,}:?\s*\|/.test(docs.innerText)) return { error: 'Markdown table rendered as text' }
    const ids = [...docs.querySelectorAll('[id]')].map(node => node.id).filter(Boolean)
    if (new Set(ids).size !== ids.length) return { error: 'Duplicate DOM IDs in documentation' }
    const reference = docs.querySelector('.reference-lab')
    if (reference) {
      if (!reference.querySelector('.reference-sample > *')) return { error: 'Missing live example' }
      const props = docs.querySelectorAll('.reference-props dt')
      if (!props.length) return { error: 'Missing component properties' }
      for (const prop of props) {
        const type = prop.nextElementSibling?.querySelector('.reference-type code')?.textContent.trim()
        if (!type || /^(unknown|other|undefined|any)$/.test(type)) return { error: 'Missing type for ' + prop.textContent }
      }
    }
    return { links, hasReference: !!reference }
  }
  return {}
}

// A CDP event that should fail a story: an uncaught exception, console.error, or an
// error log entry such as a failed request. Needs Runtime.enable and Log.enable.
export function browserError({ method, params }) {
  if (method === 'Runtime.exceptionThrown') return 'uncaught: ' + (params.exceptionDetails.exception?.description || params.exceptionDetails.text).split('\n')[0]
  if (method === 'Runtime.consoleAPICalled' && params.type === 'error') return 'console.error: ' + params.args.map(a => a.value ?? a.description ?? '').join(' ').slice(0, 300)
  if (method === 'Log.entryAdded' && params.entry.level === 'error') return 'log: ' + params.entry.text.slice(0, 300) + (params.entry.url ? ' ' + params.entry.url : '')
}

export async function waitForPreview(evaluate, { id, type }, { timeout = 10000, settle = 0 } = {}) {
  const deadline = Date.now() + timeout
  let reason = 'Preview never loaded'
  while (Date.now() < deadline) {
    try {
      const options = JSON.stringify({ id, type, timeout: deadline - Date.now(), settle })
      const result = await evaluate(`(${readPreview})(${options})`)
      if (result) return result
    } catch (error) {
      // Navigation may replace the context while CDP is attaching to the new document.
      reason = error.message.split('\n')[0]
    }
    await new Promise(ok => setTimeout(ok, 50))
  }
  return { error: reason }
}
