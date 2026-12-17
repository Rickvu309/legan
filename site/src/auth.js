export const UNREACHABLE = 'Legan can’t be reached right now. Check your connection, then try again.'

export async function api(method, path, body) {
  const init = { method, headers: { accept: 'application/json' }, credentials: 'same-origin', cache: 'no-store' }
  if (body !== undefined) {
    init.headers['content-type'] = 'application/json'
    init.body = JSON.stringify(body)
  }
  let response
  try {
    response = await fetch(path, init)
  } catch {
    return { ok: false, status: 0, code: 'network' }
  }
  const data = response.status === 204 ? null : await response.json().catch(() => null)
  if (response.ok) return { ok: true, status: response.status, data }
  const retryAfter = Number(response.headers.get('retry-after')) || 0
  return { ok: false, status: response.status, code: data?.error?.code || 'unknown', retryAfter, message: data?.error?.message || '', suggestion: data?.error?.suggestion || null }
}

export function show(step) {
  for (const section of document.querySelectorAll('[data-step]')) section.hidden = section.dataset.step !== step
  document.querySelector('main').removeAttribute('aria-busy')
}

export function busy(button, on) {
  if (!button.dataset.label) button.dataset.label = button.textContent
  button.disabled = on
  button.setAttribute('aria-busy', String(on))
  button.textContent = on ? button.dataset.busyLabel : button.dataset.label
}
