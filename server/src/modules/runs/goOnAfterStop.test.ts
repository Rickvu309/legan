import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bench } from './testing/router.ts'

for (const typed of ['Tiếp tục', 'Làm tiếp đi'.normalize('NFD')]) {
  test(`work stopped before Codex wrote anything still knows its request after the person types "${typed.normalize('NFC')}"`, async () => {
    const s = await bench()
    const desk = await s.computer('Desk')
    await s.set({ machine: desk.machineId, agent: 'codex' })
    await s.start({ sessionId: 'talk', message: 'Soạn Kế hoạch tháng 1, 12.400.000 đ' })
    const [first] = await s.claim(desk)
    assert.equal(first?.agent, 'codex')
    await s.report(desk.token, first.id, first.leaseToken, [{ seq: 1, type: 'started', sessionId: 'program-1' }])
    await s.runs.stop(s.person.accountId, first.id as Parameters<typeof s.runs.stop>[1])
    await s.report(desk.token, first.id, first.leaseToken, [{ seq: 2, type: 'stopped' }])
    await s.start({ sessionId: 'talk', message: typed })
    const [next] = await s.claim(desk)
    assert.ok(next)
    assert.match(next.prompt, /Soạn Kế hoạch tháng 1, 12\.400\.000 đ/)
  })
}
