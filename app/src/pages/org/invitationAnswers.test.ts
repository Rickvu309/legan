import assert from 'node:assert/strict'
import { test } from 'node:test'
import { available } from '../../lib/available.ts'
import { addresses, canSeeInvitations, sendInvitations } from './invitationAnswers.ts'

test('an Owner or Admin can see open invitations while the workspace is shared', () => {
  for (const role of ['Owner', 'Admin', 'Member']) {
    const alone = { workspaceInvites: false, workspace: { role }, people: [{}] }
    assert.equal(canSeeInvitations(alone), false)
    assert.equal(canSeeInvitations({ ...alone, workspaceInvites: true }), role !== 'Member')
    assert.equal(canSeeInvitations({ ...alone, workspace: { role, isShared: true } }), role !== 'Member')
    assert.equal(canSeeInvitations({ ...alone, people: [{}, {}] }), role !== 'Member')
    assert.equal(available('invites', alone), false)
    assert.equal(available('invites', { ...alone, workspaceInvites: true }), true)
    assert.equal(available('roles', alone), false)
    assert.equal(available('roles', { ...alone, people: [{}, {}] }), true)
  }
})

test('pending invitations remain visible to managers when sending closes before anyone joins', () => {
  for (const role of ['Owner', 'Admin', 'Member', 'Guest']) {
    const state = { workspaceInvites: false, workspace: { role }, people: [{}] }
    assert.equal(canSeeInvitations(state, true), role === 'Owner' || role === 'Admin')
    assert.equal(canSeeInvitations(state, false), false)
    assert.equal(available('invites', state), false)
  }
})

test('each distinct address gets its own answer and only unsent ones stay in the field', async () => {
  const list = addresses('A@example.test, a@example.test; b c d e')
  const calls: string[] = []
  const { results, remaining } = await sendInvitations(list, 'Admin', async (address, role) => {
    calls.push(address)
    assert.equal(role, 'Admin')
    if (address === 'e') return { status: 'wait', retryAfter: 61 }
    return { status: address === 'b' ? 'member' : address === 'c' ? 'invalid' : address === 'd' ? 'full' : 'sent' }
  })
  assert.deepEqual(calls, ['a@example.test', 'b', 'c', 'd', 'e'])
  assert.deepEqual(results.map(r => r.message), ['Invited', 'Already a member', 'Check the email address.', '50 invitations are pending. Withdraw one first.', 'Try again in 2 minutes.'])
  assert.equal(remaining, 'b, c, d, e')
})

test('a sender limit pauses the batch and keeps the remaining addresses for retry', async () => {
  const calls: string[] = []
  const reply = await sendInvitations(['a', 'b', 'c'], 'Member', async address => {
    calls.push(address)
    return address === 'b' ? { status: 'wait', retryAfter: 90 } : { status: 'sent' }
  })
  assert.deepEqual(calls, ['a', 'b'])
  assert.deepEqual(reply.results.map(r => r.message), ['Invited', 'Try again in 2 minutes.'])
  assert.equal(reply.remaining, 'b, c')
})

test('losing permission or closing invitations stops the batch with the remaining addresses editable', async () => {
  for (const status of [403, 404]) {
    const { results, remaining } = await sendInvitations(['a', 'b', 'c'], 'Member', async address => {
      if (address === 'a') return { status: 'sent' }
      throw Object.assign(new Error(), { status })
    })
    assert.equal(remaining, 'b, c')
    assert.deepEqual(results.map(r => r.message), ['Invited', status === 403 ? 'Only an Owner or Admin can invite people.' : 'Invitations are closed.'])
  }
})

test('each address goes with the name the Owner confirmed', async () => {
  const calls: unknown[] = []
  const reply = await sendInvitations(['a', 'b'], 'Admin', async (...args) => {
    calls.push(args)
    return { status: 'sent' }
  }, 'Studio Lead')
  assert.deepEqual(calls, [['a', 'Admin', 'Studio Lead', false], ['b', 'Admin', 'Studio Lead', false]])
  assert.equal(reply.remaining, '')
})

test('a request for the Owner’s name keeps the addresses and the server’s words', async () => {
  const calls: string[] = []
  const reply = await sendInvitations(['a', 'b'], 'Member', async address => {
    calls.push(address)
    return { status: 'invalid_name', message: 'Choose your name.' }
  })
  assert.deepEqual(calls, ['a'])
  assert.equal(reply.nameError, 'Choose your name.')
  assert.equal(reply.remaining, 'a, b')
  assert.deepEqual(reply.results, [])
})

test('cancelling a batch lets the current invitation finish and leaves the rest unsent', async () => {
  const controller = new AbortController()
  const first = Promise.withResolvers<void>()
  const calls: string[] = []
  const sending = sendInvitations(['a', 'b', 'c'], 'Member', async address => {
    calls.push(address)
    await first.promise
    return { status: 'sent' }
  }, 'Studio Lead', controller.signal)
  assert.deepEqual(calls, ['a'])
  controller.abort()
  first.resolve()
  const reply = await sending
  assert.deepEqual(calls, ['a'])
  assert.equal(reply.remaining, 'b, c')
  assert.deepEqual(reply.results.map(result => result.address), ['a'])
})

test('an invitation with Factory asks for it on every address and a closed workspace says so once', async () => {
  const asked: unknown[] = []
  const { results } = await sendInvitations(['a@example.test', 'b@example.test'], 'Member', async (_address, _role, _name, factory) => {
    asked.push(factory)
    throw Object.assign(new Error('closed'), { status: 403, code: 'factory_closed' })
  }, undefined, undefined, true)
  assert.deepEqual(asked, [true])
  assert.deepEqual(results.map(r => r.message), ['Members of this workspace can’t have Factory yet.'])
})
