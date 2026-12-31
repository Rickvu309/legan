import type { Person } from '../../../../shared/index.ts'

export function profileUsername(me: Pick<Person, 'username' | 'email'>, saved?: string) {
  return me.username ?? saved ?? me.email?.split('@')[0] ?? ''
}
