import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SHARED, bench } from './testing/router.ts'

test('work sent back to the first program tells it what was said while the other one answered', async () => {
  const s = await bench()
  const desk = await s.computer('Desk')
  await s.set({ machine: desk.machineId })
  const codex = (await s.keyOf(desk, 'codex')).source
  const ask = (message: string) => s.start({ sessionId: 'talk', message })
  const send = async (id: string, source: string) => {
    const sent = await s.post(`/api/runs/${id}/rerun`, { pick: { source } })
    assert.equal(sent.status, 200)
  }
  let turn = 0
  const take = async (last: object) => {
    const [spec] = await s.claim(desk)
    assert.ok(spec)
    turn += 1
    assert.equal((await s.report(desk.token, spec.id, spec.leaseToken, [{ seq: 1, type: 'started', sessionId: `program-${turn}` }, { seq: 2, ...last }])).status, 200)
    return spec
  }
  const stopped = async () => {
    const [spec] = await s.claim(desk)
    assert.ok(spec)
    await s.report(desk.token, spec.id, spec.leaseToken, [{ seq: 1, type: 'started', sessionId: `program-${turn += 1}` }])
    await s.runs.stop(s.person.accountId, spec.id as Parameters<typeof s.runs.stop>[1])
    await s.report(desk.token, spec.id, spec.leaseToken, [{ seq: 2, type: 'stopped' }])
    return spec
  }

  await ask('Soạn Kế hoạch tháng 1 cho Nguyễn Thị Ánh')
  await take({ type: 'done', text: 'Ngân sách là 12.400.000 đ.' })
  await ask('Tính lại ngân sách')
  await send((await stopped()).id, codex)
  const second = await take({ type: 'done', text: 'Ngân sách đúng là 15.000.000 đ.' })
  assert.equal(second.agent, 'codex')
  await ask('Thêm lãi 4,5 % từ 05/01/2027')
  await send((await stopped()).id, SHARED)
  const [back] = await s.claim(desk)
  assert.ok(back)
  assert.deepEqual([back.agent, back.resumeSessionId], ['claude', 'program-2'])
  assert.match(back.prompt, /Thêm lãi 4,5 % từ 05\/01\/2027/)
  assert.match(back.prompt, /Ngân sách đúng là 15\.000\.000 đ\./)
})

test('a message typed for the first program again tells it what was said while another account was chosen', async () => {
  const s = await bench()
  const desk = await s.computer('Desk')
  await s.set({ machine: desk.machineId })
  const codex = (await s.keyOf(desk, 'codex')).source
  let turn = 0
  const say = async (message: string, source: string, text: string) => {
    await s.start({ sessionId: 'talk', message, pick: { source } })
    const [spec] = await s.claim(desk)
    assert.ok(spec)
    turn += 1
    assert.equal((await s.report(desk.token, spec.id, spec.leaseToken, [{ seq: 1, type: 'started', sessionId: `program-${turn}` }, { seq: 2, type: 'done', text }])).status, 200)
    return spec
  }
  await say('Soạn Kế hoạch tháng 1 cho Nguyễn Thị Ánh', SHARED, 'Ngân sách là 12.400.000 đ.')
  const second = await say('Tính lại ngân sách', codex, 'Ngân sách đúng là 15.000.000 đ.')
  assert.equal(second.agent, 'codex')
  assert.match(second.prompt, /Ngân sách là 12\.400\.000 đ\./)
  const back = await say('Thêm lãi 4,5 % từ 05/01/2027', SHARED, 'Xong.')
  assert.deepEqual([back.agent, back.resumeSessionId], ['claude', 'program-1'])
  assert.match(back.prompt, /Tính lại ngân sách/)
  assert.match(back.prompt, /Ngân sách đúng là 15\.000\.000 đ\./)
})
