import { HttpError, newId, type Clock, type Tx } from '../../platform/index.ts'
import type { IdentityHandle } from '../identity/index.ts'
import { membershipWrite } from './changeRights.ts'
import type { Mutation, Policy, Reader, WorkspaceHandle } from './index.ts'
import { PEOPLE_COLLECTION } from './members.ts'
import { lockAccount, takeOut } from './mutate.ts'

function names(name: string) {
  const words = name.split(' ')
  const initials = words.slice(0, 2).map(word => [...word][0]).join('').toUpperCase()
  return { name, first: words[0], initials }
}

export function connectInvitations(identity: IdentityHandle, records: WorkspaceHandle, clock: Clock, rules: ReadonlyMap<string, Policy>) {
  function fresh(reader: Reader, role: 'Admin' | 'Member', name: string, factory = false) {
    return {
      id: records.storedPerson(reader), ...names(name), role, ...(factory && { factory }), teams: [], online: false, lastSeen: '', localTime: '',
      title: '', color: '#647572', joined: clock.now().toISOString().slice(0, 10),
    }
  }

  async function write(tx: Tx, reader: Reader, change: Pick<Mutation, 'op' | 'data'>) {
    const id = records.storedPerson(reader)
    const mutation: Mutation = {
      mutationId: 'workspace:member:' + newId('mut', clock.now().getTime()),
      collection: PEOPLE_COLLECTION, id, ...change,
    }
    const [result] = await records.mutate(reader.workspace, 'server:workspace', [mutation], { tx })
    if (result?.status === 'refused' && result.reason === 'too_large' && change.op === 'patch' && change.data?.['name']) {
      throw new HttpError(400, 'invalid_name', 'Your profile is full.')
    }
    if (result?.status !== 'applied') throw new Error('The membership change could not be written to the workspace.')
  }

  async function changeMember(tx: Tx, reader: Reader, role?: 'Admin' | 'Member', factory = false) {
    const id = records.storedPerson(reader)
    const stored = await records.get(reader.workspace, PEOPLE_COLLECTION, id, { tx })
    if (stored) {
      const granted = (stored.data?.['factory'] === true) === factory ? {} : { factory }
      await write(tx, reader, role ? { op: 'patch', data: { role, ...granted } } : { op: 'delete' })
    } else if (!role) await takeOut(tx, clock, rules, identity, reader.workspace, [id])
  }

  const effects: Parameters<IdentityHandle['memberships']>[0] = {
    lockWorkspace: lockAccount,
    membershipWrite,
    async joined(tx, reader, role, name, factory) {
      if (!name) throw new Error('Joining a workspace requires a name.')
      await write(tx, reader, { op: 'put', data: fresh(reader, role, name, factory) })
    },
    profileRevision: async (tx, reader) => (await records.get(reader.workspace, PEOPLE_COLLECTION, records.storedPerson(reader), { tx }))?.rev,
    roleChanged: changeMember,
    leaving: (tx, reader) => changeMember(tx, reader),
    wake: records.wakeReaders,
  }
  identity.invitations(effects, async (tx, reader) => {
    const profile = await records.get(reader.workspace, PEOPLE_COLLECTION, records.storedPerson(reader), { tx })
    return profile?.data?.name ?? null
  }, async (tx, reader, name) => {
    const current = await records.get(reader.workspace, PEOPLE_COLLECTION, records.storedPerson(reader), { tx })
    await write(tx, reader, current ? { op: 'patch', data: names(name) } : { op: 'put', data: fresh(reader, 'Admin', name) })
  })
  identity.memberships(effects)
}
