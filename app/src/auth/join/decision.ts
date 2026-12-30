import type { createAuthApi } from '../../lib/remote/auth.ts'

type Answer = ReturnType<typeof createAuthApi.invitations>['answer']

function problem(name: string) {
  if (!name) return 'Enter your name.'
  if (name.includes('@')) return 'Use a name without @.'
  return name.length > 64 ? 'Use a name of 64 characters or fewer.' : ''
}

export function decision(answer: Answer) {
  let busy = false
  return (id: string, accept: boolean, value: string) => {
    if (busy) return
    const name = value.normalize('NFC').trim().replace(/\s+/g, ' ')
    const message = accept && problem(name)
    if (message) return { message }
    busy = true
    return answer(id, accept ? { accept, name } : { accept }).then(result => {
      busy = result.status === 'accepted' || result.status === 'expired'
      return result
    })
  }
}
