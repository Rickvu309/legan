import assert from 'node:assert/strict'
import type { Computer } from '../../../../shared/index.ts'
import { AGENTS } from '../agent/agentList.ts'
import { getState, update } from '../store.ts'

const computer: Computer = {
  id: 'desk', name: 'Desktop', os: 'Linux', status: 'online', lastSeenAt: '2026-12-24T10:00:00Z', runnerVersion: '0.3.0', updateAvailable: false,
  agents: [{ id: 'grok', name: 'Grok Build', version: '1.0.121', model: null }],
}

export function whenAble(read: () => string, before: string, after: string) {
  const { can } = AGENTS.grok
  const builds = can.builds
  const computers = getState()?.computers
  try {
    for (const enabled of [false, true]) {
      can.builds = enabled
      for (const open of [false, true]) {
        update({ computers: open ? [computer] : [] })
        assert.equal(read(), enabled && open ? after : before, `builds ${enabled}, open ${open}`)
      }
    }
  } finally {
    can.builds = builds
    update({ computers })
  }
}
