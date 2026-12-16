import { api, busy, show, UNREACHABLE } from '/auth.js'

const $ = id => document.getElementById(id)

async function load() {
  const result = await api('GET', '/api/auth/session')
  if (result.ok) {
    $('account-email').textContent = result.data.account.email
    show('signed-in')
    return
  }
  if (result.status === 401) {
    location.replace('/login')
    return
  }
  show('offline')
  $('offline-title').focus()
}

$('sign-out').addEventListener('click', async event => {
  const button = event.currentTarget
  busy(button, true)
  const result = await api('POST', '/api/auth/sign-out', {})
  if (result.ok) {
    location.replace('/login')
    return
  }
  busy(button, false)
  $('sign-out-error').textContent = UNREACHABLE
})

$('retry').addEventListener('click', () => {
  show('loading')
  load()
})

load()
