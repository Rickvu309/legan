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
  const seen = window.__seen ??= []
  let polls = 0
  const listen = () => {
    const channel = window.__STORYBOOK_ADDONS_CHANNEL__
    if (!channel || window.__heard) return
    window.__heard = true
    seen.push('listening@' + Math.round(performance.now()))
    channel.on('storyRendered', name => seen.push(name.split('--')[1] + '@' + performance.now().toFixed(1)))
    channel.on('storyRenderPhaseChanged', c => seen.push((c.storyId ?? '').split('--')[1] + ':' + c.newPhase + '@' + performance.now().toFixed(1)))
  }
  listen()
  while (last(event) !== id) {
    listen()
    polls++
    const failed = failure()
    if (failed) return failed
    if (Date.now() > deadline) return { timeout: true, trace: seen.join(' '), polls }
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
      reason = error.message.split('\n')[0]
    }
    await new Promise(ok => setTimeout(ok, 50))
  }
  return { error: reason }
}

async function readFrames(settleSource, timeout) {
  const deadline = Date.now() + timeout
  for (const frame of document.querySelectorAll('iframe[src]')) {
    const url = new URL(frame.src)
    const id = url.origin === location.origin && url.pathname.endsWith('/iframe.html') && url.searchParams.get('id')
    if (!id) continue
    const last = name => frame.contentWindow?.__STORYBOOK_ADDONS_CHANNEL__?.last(name)?.[0]
    while (last('storyRendered') !== id && last('docsRendered') !== id) {
      const failed = last('storyThrewException') || last('playFunctionThrewException') || last('storyErrored')
      if (failed) return 'The story inside the frame, ' + id + ', failed: ' + (failed.message || failed.title || failed)
      if (Date.now() > deadline) return 'The story inside the frame, ' + id + ', did not render within ' + timeout / 1000 + ' s'
      await new Promise(ok => setTimeout(ok, 25))
    }
    const unsettled = await frame.contentWindow.eval('(' + settleSource + ')()')
    if (unsettled) return 'The story inside the frame, ' + id + ': ' + unsettled
  }
  return ''
}

export const waitForFrames = (evaluate, settle, { timeout = 20000 } = {}) => evaluate(`(${readFrames})(${JSON.stringify(String(settle))}, ${timeout})`)
