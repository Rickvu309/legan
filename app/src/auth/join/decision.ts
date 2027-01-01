import type { createAuthApi } from '../../lib/remote/auth.ts'

type Answer = ReturnType<typeof createAuthApi.invitations>['answer']

const VISIBLE = /[^\p{White_Space}\p{Default_Ignorable_Code_Point}\p{Cc}\u2800\ufff9-\ufffb]/u

function problem(name: string) {
  if (!name) return 'Enter your name.'
  if (name.includes('@')) return 'Use a name without @.'
  if (name.length > 64) return 'Use a name of 64 characters or fewer.'
  if (!VISIBLE.test(name) || /[\p{Bidi_Control}\p{Cc}]/u.test(name)) return 'Enter a name that can be seen.'
  return name.toLowerCase() === 'legan' ? 'Choose a different name.' : ''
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
