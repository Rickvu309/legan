import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { SignInReason, SignInStep, TailscaleFound, TailscaleOnComputer, TailscaleSignIn } from '../../../../shared/index.ts'
import { RIGHTS_BACK, RIGHTS_COMMAND, SIGN_IN_TEXT, blocksJoining, installOn, isSignInPage, signInView } from './tailscaleSignIn.ts'

const signIn = (step: SignInStep, reason: SignInReason | null = null): TailscaleSignIn => ({ step, reason, askedAt: '2026-12-30T10:00:00.000Z', endsAt: null })
const found = (tailscale: TailscaleFound | null, more: Partial<TailscaleOnComputer> = {}): TailscaleOnComputer => ({ not: null, tailscale, network: null, recent: true, signIn: null, ...more })
const view = (state: TailscaleOnComputer | null, status: 'online' | 'offline' = 'online', name = 'Laptop') => signInView(state, { name, hub: 'Desktop', computer: { status } })
const does = (state: TailscaleOnComputer) => view(state)?.act?.does ?? null

test('every reason a runner can give has a sentence of its own, and the page has none that nobody gives', () => {
  const source = readFileSync(new URL('../../../../runner/tailscale-sign-in.mjs', import.meta.url), 'utf8')
  const list = /export const SIGN_IN_REASONS = \[([^\]]+)\]/.exec(source)?.[1] ?? ''
  const given = Array.from(list.matchAll(/'(\w+)'/g), match => match[1]!)
  assert.ok(given.length > 8)
  assert.deepEqual(Object.keys(SIGN_IN_TEXT).toSorted(), [...given, 'no_answer'].toSorted())
  const texts = Object.values(SIGN_IN_TEXT).map(text => text('Laptop'))
  assert.equal(new Set(texts).size, texts.length)
  for (const text of texts) assert.match(text, /^[^_]*Laptop[^_]*\.$/)
})

test('each state of Tailscale has its one button, and a connected computer has none', () => {
  assert.deepEqual((['missing', 'stopped', 'signed_out', 'ended', 'needs_approval', 'unreadable'] as const).map(one => view(found(one))?.act?.words ?? null),
    ['Install', 'Start Tailscale', 'Approve Laptop', 'Approve Laptop', 'Open Tailscale', null])
  assert.equal(view(found('running')), null)
  assert.equal(view(found('running', { signIn: signIn('failed', 'no_link') })), null)
  assert.equal(view(found('running', { signIn: signIn('joined') }))?.mark?.label, 'Connected')
})

test('the first approval says that work needs a paid plan', () => {
  assert.match(view(found('signed_out'))!.lines.join(' '), /for work you need a paid one/)
  assert.match(view(found('signed_out', { signIn: signIn('link') }))!.lines.join(' '), /for work you need a paid one/)
})

test('a sign-in goes from the link to Tailscale’s page, and asks for a right only with a command', () => {
  assert.equal(view(found('signed_out', { signIn: signIn('asked') }))?.act?.wait, 'Getting the link…')
  assert.equal(view(found('stopped', { signIn: signIn('asked') }))?.act?.wait, 'Starting…')
  assert.equal(does(found('signed_out', { signIn: signIn('link') })), 'open')
  const rights = view(found('signed_out', { signIn: signIn('needs_rights') }))
  assert.deepEqual([rights?.command?.run, rights?.command?.back, rights?.act], [RIGHTS_COMMAND, RIGHTS_BACK, null])
  assert.match(rights?.command?.after ?? '', /From then on, your user on Laptop can control Tailscale/)
})

test('before an approval starts, the page says what it does to automatic updates, and nowhere else', () => {
  const says = (state: TailscaleOnComputer) => !!view(state)?.lines.includes('If you turned off Tailscale’s automatic updates there, they go back to your network’s default.')
  for (const one of ['signed_out', 'ended'] as const) assert.deepEqual([says(found(one)), says(found(one, { signIn: signIn('link') })), says(found(one, { not: 'too_old' }))], [true, false, false])
  for (const one of ['missing', 'stopped', 'needs_approval', 'unreadable', 'running'] as const) assert.equal(says(found(one)), false)
})

test('a connected computer whose network couldn’t be compared says so and can still join', () => {
  const unknown = found('running', { network: 'unknown', signIn: signIn('joined') })
  assert.match(view(unknown)!.lines.join(' '), /couldn’t compare its network with the one of Desktop/)
  assert.deepEqual(view({ ...unknown, network: 'same' })!.lines, [])
  assert.equal(view({ ...unknown, signIn: null }), null)
  assert.equal(blocksJoining(unknown, 'Laptop'), null)
})

test('after an hour an approval asks for a code first, starting Tailscale doesn’t, and nobody is asked to log out', () => {
  const act = (state: TailscaleOnComputer) => { const { does: what, confirm } = view(state)?.act ?? {}; return [what, confirm] }
  assert.deepEqual(act(found('signed_out', { recent: false })), ['ask', true])
  assert.deepEqual(act(found('ended', { recent: false })), ['ask', true])
  assert.deepEqual(act(found('signed_out', { recent: false, signIn: signIn('link') })), ['open', true])
  assert.deepEqual(act(found('stopped', { recent: false })), ['ask', false])
  assert.deepEqual(act(found('signed_out')), ['ask', false])
  for (const one of ['missing', 'needs_approval'] as const) assert.equal(act(found(one, { recent: false }))[1], false)
  for (const tailscale of ['missing', 'stopped', 'signed_out', 'ended', 'needs_approval'] as const) assert.doesNotMatch(JSON.stringify(view(found(tailscale, { recent: false }))), /log out/i)
})

test('a reason goes away once the computer is past it, and a later reason still gets a sentence', () => {
  const problem = (one: TailscaleFound, reason: string) => view(found(one, { signIn: signIn('failed', reason as SignInReason) }))?.problem
  assert.equal(problem('signed_out', 'not_installed'), null)
  assert.equal(problem('signed_out', 'did_not_start'), null)
  assert.equal(problem('stopped', 'did_not_start'), SIGN_IN_TEXT.did_not_start('Laptop'))
  assert.equal(problem('signed_out', 'not_approved'), SIGN_IN_TEXT.not_approved('Laptop'))
  assert.equal(problem('signed_out', 'a_later_word'), SIGN_IN_TEXT.failed('Laptop'))
})

test('a computer that can’t be asked gets the way out instead of a button that does nothing', () => {
  assert.equal(view(found('signed_out'), 'offline')?.act?.wait, 'Laptop is offline.')
  const old = view(found('signed_out', { not: 'too_old' }))
  assert.equal(old?.act, null)
  assert.match(old!.lines.join(' '), /too old/)
  for (const not of ['not_open', 'windows'] as const) assert.equal(view(found('signed_out', { not })), null)
  assert.equal(view(found(null)), null)
  assert.equal(view(null), null)
})

test('a computer in another network is named and can’t join the hub', () => {
  const other = found('running', { network: 'other', signIn: signIn('joined') })
  assert.equal(view(other)?.label, 'Laptop joined another Tailscale network')
  assert.match(view(other)!.lines.join(' '), /Sign out of Tailscale on Laptop itself/)
  assert.equal(blocksJoining(other, 'Laptop'), 'Laptop is in another Tailscale network.')
  assert.equal(blocksJoining(found('signed_out'), 'Laptop'), 'Connect Laptop to Tailscale first.')
  for (const one of [found('running', { network: 'same' }), found('running'), found('unreadable'), found(null), null]) assert.equal(blocksJoining(one, 'Laptop'), null)
})

test('a Mac that waits for its person says what to do there, and never to sign in there itself', () => {
  const on = (os: string, state: TailscaleOnComputer) => signInView(state, { name: 'Mini', hub: 'Desktop', computer: { status: 'online', os } })
  const mac = on('macOS 26.1', found('unreadable'))
  assert.deepEqual([mac?.label, mac?.lines, mac?.act], ['Open Tailscale on Mini', ['Allow what macOS asks there. It asks this once, after Tailscale is installed.', 'This page goes on by itself.'], null])
  assert.equal(on('Ubuntu 24.04', found('unreadable'))?.label, 'Legan can’t read Tailscale on Mini')
  const ended = (tailscale: TailscaleFound) => found(tailscale, { signIn: signIn('failed', 'unreadable') })
  assert.doesNotMatch(JSON.stringify([on('macOS 26.1', ended('unreadable')), on('macOS 26.1', ended('signed_out'))]), /Sign in on Mini itself/)
  assert.match(on('macOS 26.1', ended('signed_out'))?.problem ?? '', /Open Tailscale there, allow what macOS asks, then try again/)
  assert.equal(on('Ubuntu 24.04', ended('signed_out'))?.problem, SIGN_IN_TEXT.unreadable('Mini'))
})

test('only the sign-in page of Tailscale opens', () => {
  assert.equal(isSignInPage('https://login.tailscale.com/a/example000'), true)
  for (const link of ['http://login.tailscale.com/a/example000', 'https://login.tailscale.com.example.com/a/example000', 'https://me@login.tailscale.com/a/example000', 'https://login.tailscale.com:444/a/example000', 'https://login.tailscale.com/admin', 'javascript:alert(1)', '', null]) assert.equal(isSignInPage(link), false)
})

test('a long name leaves the button short, and each system gets its own command', () => {
  assert.equal(view(found('signed_out'), 'online', 'WORKSTATION-WAREHOUSE-01-EAST')?.act?.words, 'Approve')
  assert.match(installOn('macOS 16.2').command, /^brew /)
  assert.match(installOn('Ubuntu 24.04').command, /^curl /)
})
