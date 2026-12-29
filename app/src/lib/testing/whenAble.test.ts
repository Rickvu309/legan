import assert from 'node:assert/strict'
import type { Computer } from '../../../../shared/index.ts'
import { AGENTS } from '../agent/agentList.ts'
import { getState, update } from '../store.ts'

const linux: Computer = {
  id: 'desk', name: 'Desktop', os: 'Linux', status: 'online', lastSeenAt: '2026-12-24T10:00:00Z', runnerVersion: '0.3.0', updateAvailable: false,
  agents: [{ id: 'grok', name: 'Grok Build', version: '1.0.121', model: null }],
}

const mac: Computer = { ...linux, id: 'mac', name: 'Laptop', os: 'macOS', agents: linux.agents.map(agent => ({ ...agent, problem: 'not_on_mac' })) }
const windows: Computer = { ...linux, id: 'pc', name: 'PC', os: 'Windows 11' }

export function withComputers(check: (list: Computer[], documents: boolean, builds: boolean) => void) {
  const { can } = AGENTS.grok
  const { documents, builds } = can
  const computers = getState()?.computers
  try {
    for (const enabled of [{ documents: true, builds: true }, { documents: true, builds: false }, { documents: false, builds: false }]) {
      Object.assign(can, enabled)
      for (const list of [[mac, windows, linux], [mac], [windows], [linux], []]) {
        update({ computers: list })
        check(list, enabled.documents, enabled.builds)
      }
    }
  } finally {
    Object.assign(can, { documents, builds })
    update({ computers })
  }
}

export function whenAble(ability: 'documents' | 'builds', read: () => string, before: string, after: string) {
  withComputers((list, documents, builds) => {
    const enabled = ability === 'documents' ? documents : builds
    assert.equal(read(), enabled && list.includes(linux) ? after : before, JSON.stringify({ documents, builds, computers: list.map(c => c.id) }))
  })
}
