import { useState } from 'react'
import type { MouseEvent } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import type { AuthResult, SignInEnv, Step, StepProps } from './live.ts'
import { expect, fireEvent, fn, userEvent, waitFor, within } from 'storybook/test'
import { AuthFlow } from './AuthFlow.tsx'
import { Auth, resetAuth } from './Auth.tsx'
import { Login } from './Login.tsx'
import { Invitations } from '../pages/invitations/index.tsx'
import { invitationNotice } from '../pages/invitations/notice.ts'
import { Button, OverlayHost } from '../design-system/index.ts'
import { COPY, UNREACHABLE, startMessage, verifyMessage } from './copy.ts'
import { createAuthApi } from '../lib/remote/auth.ts'
import { reset, update } from '../lib/store.ts'
import { navigate } from '../lib/router.ts'

export default {
  title: 'Pages/Access/Log in',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: { layout: 'fullscreen', controls: { disable: true }, actions: { disable: true } },
} satisfies Meta

type Story = StoryObj

const noop = () => {}
const handlers = { onEmailChange: noop, onSubmit: noop, onCodeChange: noop, onResend: noop, onChangeEmail: noop, onNameChange: noop, onSlugChange: noop, onRetry: noop }
const defaults: Record<Step, Partial<StepProps[Step]>> = { join: {}, email: {}, code: { email: 'linh@tranadvisory.example' }, workspace: { address: 'tran-advisory', email: 'linh@tranadvisory.example' }, link: {}, again: {}, 'still-in': { href: '/logout' } }
const dark = { globals: { theme: 'dark' } }
const screen = (step: Step, props: Partial<StepProps[Step]>, name: string): Story => ({ name, render: () => <AuthFlow step={step} home="/" props={{ ...handlers, ...defaults[step], ...props }} /> })

const SPAM = /^Check your spam folder/
const withoutHelp = async ({ canvasElement }: { canvasElement: HTMLElement }) => {
  await expect(within(canvasElement).queryByRole('button', { name: 'Help' })).toBeNull()
}

export const LogInEmail: Story = {
  ...screen('email', {}, 'Email'),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('heading', { name: COPY.emailTitle })).toBeVisible()
    await expect(canvas.getByRole('link', { name: 'Sign up' })).toHaveAttribute('href', '/signup')
    const mark = within(canvas.getByRole('link', { name: 'Legan home' })).getByRole('img', { name: 'Legan' })
    const token = document.createElement('i')
    token.style.color = 'light-dark(var(--on-bright), var(--on-fill))'
    canvasElement.append(token)
    const brand = getComputedStyle(token).color
    token.remove()
    await expect(getComputedStyle(mark.querySelector('path')!).fill).toBe(brand)
  },
}
export const LogInEmailDark = { ...LogInEmail, ...dark, name: 'Email, dark' }
const described = (props: Partial<StepProps['email']>, name: string, ...lines: string[]): Story => ({
  ...screen('email', props, name),
  play: async ({ canvasElement }) => {
    const email = within(canvasElement).getByRole('textbox', { name: 'Email address' })
    await expect(email).toHaveFocus()
    await expect(email).toHaveAccessibleDescription(lines.join(' '))
  },
})
export const LogInEmailNoticeRead = described({ notice: COPY.mayBeLeft, error: COPY.emailMissing }, 'Email, the field reads the line under the title', COPY.mayBeLeft, COPY.emailMissing)
export const LogInEmailProductRead = described({ product: { name: 'Office', docs: '/get-started/quickstart' } }, 'Email, the field reads where you continue to', COPY.emailLead('Office'))
export const LogInEmailTyped = screen('email', { email: 'linh@tranadvisory.example' }, 'Email typed')
export const LogInEmailTypedDark = { ...LogInEmailTyped, ...dark, name: 'Email typed, dark' }
export const LogInEmailMissing = screen('email', { error: COPY.emailMissing }, 'Email missing')
export const LogInEmailMissingDark = { ...LogInEmailMissing, ...dark, name: 'Email missing, dark' }
export const LogInEmailInvalid = screen('email', { email: 'linh@tranadvisory', error: COPY.emailInvalid }, 'Email invalid')
export const LogInEmailInvalidDark = { ...LogInEmailInvalid, ...dark, name: 'Email invalid, dark' }
export const LogInEmailSending = screen('email', { email: 'linh@tranadvisory.example', busy: true }, 'Email sending')
export const LogInEmailSendingDark = { ...LogInEmailSending, ...dark, name: 'Email sending, dark' }
export const LogInEmailRateLimited = screen('email', { email: 'linh@tranadvisory.example', error: startMessage({ code: 'auth_rate_limited', retryAfter: 42 }) }, 'Email rate limited')
export const LogInEmailRateLimitedDark = { ...LogInEmailRateLimited, ...dark, name: 'Email rate limited, dark' }
export const LogInEmailMailFailed = screen('email', { email: 'linh@tranadvisory.example', error: startMessage({ code: 'mail_failed' }) }, 'Email mail failed')
export const LogInEmailMailFailedDark = { ...LogInEmailMailFailed, ...dark, name: 'Email mail failed, dark' }
export const LogInEmailUnreachable = screen('email', { email: 'linh@tranadvisory.example', error: UNREACHABLE }, 'Email unreachable')
export const LogInEmailUnreachableDark = { ...LogInEmailUnreachable, ...dark, name: 'Email unreachable, dark' }
export const LogInEmailLinkUsed = screen('email', { error: COPY.linkUsed }, 'Email link used')
export const LogInEmailLinkUsedDark = { ...LogInEmailLinkUsed, ...dark, name: 'Email link used, dark' }
export const LogInEmailSessionExpired = screen('email', { email: 'linh@tranadvisory.example', error: COPY.sessionExpired }, 'Email session expired')
export const LogInEmailSessionExpiredDark = { ...LogInEmailSessionExpired, ...dark, name: 'Email session expired, dark' }
export const LogInCode = screen('code', { wait: 60 }, 'Code')
export const LogInCodeDark = { ...LogInCode, ...dark, name: 'Code, dark' }
export const LogInCodeAddressRead: Story = {
  ...screen('code', { error: verifyMessage({ code: 'auth_code_invalid' }), wait: 30 }, 'Code, the field names the address the code went to'),
  play: async ({ canvasElement }) => {
    const code = within(canvasElement).getByRole('textbox', { name: 'Sign-in code' })
    await expect(code).toHaveFocus()
    await expect(code).toHaveAccessibleDescription(/linh@tranadvisory\.example/)
    await expect(code, 'the error is still read').toHaveAccessibleDescription(new RegExp(verifyMessage({ code: 'auth_code_invalid' })))
  },
}
export const LogInCodeHelp: Story = {
  ...screen('code', { wait: 60 }, 'Code, Help open'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'Help' }))
    await waitFor(() => expect(c.getByText(SPAM)).toBeVisible())
    await expect(c.queryByText(COPY.remembers)).toBeNull()
    await expect(c.queryByRole('button', { name: 'Forget last sign-in method' })).toBeNull()
  },
}
export const LogInCodeHelpDark = { ...LogInCodeHelp, ...dark, name: 'Code, Help open, dark' }
export const LogInCodeTyped = screen('code', { code: '1234', wait: 48 }, 'Code typed')
export const LogInCodeTypedDark = { ...LogInCodeTyped, ...dark, name: 'Code typed, dark' }
export const LogInCodeChecking = screen('code', { code: '123456', busy: true, wait: 45 }, 'Code checking')
export const LogInCodeCheckingDark = { ...LogInCodeChecking, ...dark, name: 'Code checking, dark' }
export const LogInCodeShort = screen('code', { code: '123', error: COPY.codeShort, wait: 40 }, 'Code short')
export const LogInCodeShortDark = { ...LogInCodeShort, ...dark, name: 'Code short, dark' }
export const LogInCodeWrong = screen('code', { code: '111111', error: verifyMessage({ code: 'auth_code_invalid' }), wait: 30 }, 'Code wrong')
export const LogInCodeWrongDark = { ...LogInCodeWrong, ...dark, name: 'Code wrong, dark' }
export const LogInCodeTooManyTries = screen('code', { code: '999999', error: verifyMessage({ code: 'auth_too_many_tries' }) }, 'Code too many tries')
export const LogInCodeTooManyTriesDark = { ...LogInCodeTooManyTries, ...dark, name: 'Code too many tries, dark' }
export const LogInCodeResendReady = screen('code', {}, 'Code resend ready')
export const LogInCodeResendReadyDark = { ...LogInCodeResendReady, ...dark, name: 'Code resend ready, dark' }
export const LogInCodeResending = screen('code', { resending: true }, 'Code resending')
export const LogInCodeResendingDark = { ...LogInCodeResending, ...dark, name: 'Code resending, dark' }
export const LogInCodeResent = screen('code', { status: COPY.resent, wait: 60 }, 'Code resent')
export const LogInCodeResentDark = { ...LogInCodeResent, ...dark, name: 'Code resent, dark' }
export const LogInCodeResendLimited = screen('code', { error: startMessage({ code: 'auth_rate_limited', retryAfter: 42 }), wait: 42 }, 'Code resend limited')
export const LogInCodeResendLimitedDark = { ...LogInCodeResendLimited, ...dark, name: 'Code resend limited, dark' }
export const LogInCodeResendLimitedMinutes = screen('code', { error: startMessage({ code: 'auth_rate_limited', retryAfter: 2412 }), wait: 2412 }, 'Code resend limited for minutes')
export const LogInCodeLongEmail = screen('code', { email: 'nguyen.thi.minh.chau.partner@longfirmname-legal-advisory.com.vn', wait: 60 }, 'Code long email')
export const LogInCodeLongEmailDark = { ...LogInCodeLongEmail, ...dark, name: 'Code long email, dark' }
export const LogInWorkspace: Story = { ...screen('workspace', {}, 'Workspace'), play: withoutHelp }
export const LogInWorkspaceDark = { ...LogInWorkspace, ...dark, name: 'Workspace, dark' }
export const LogInWorkspaceTyped = screen('workspace', { name: 'Tran Advisory', address: 'tran-advisory' }, 'Workspace typed')
export const LogInWorkspaceTypedDark = { ...LogInWorkspaceTyped, ...dark, name: 'Workspace typed, dark' }
export const LogInWorkspaceMissing = screen('workspace', { nameError: COPY.nameMissing }, 'Workspace missing')
export const LogInWorkspaceMissingDark = { ...LogInWorkspaceMissing, ...dark, name: 'Workspace missing, dark' }
export const LogInWorkspaceNameTooLong = screen('workspace', { name: 'Tran Advisory', address: 'tran-advisory', nameError: COPY.nameLong }, 'Workspace name too long')
export const LogInWorkspaceNameTooLongDark = { ...LogInWorkspaceNameTooLong, ...dark, name: 'Workspace name too long, dark' }
export const LogInWorkspaceCreating = screen('workspace', { name: 'Tran Advisory', address: 'tran-advisory', busy: true }, 'Workspace creating')
export const LogInWorkspaceCreatingDark = { ...LogInWorkspaceCreating, ...dark, name: 'Workspace creating, dark' }
export const LogInWorkspaceTaken = screen('workspace', { name: 'Kestrel Co', address: 'kestrel-co', editing: true, slug: 'kestrel-co-2', slugError: 'office.legan.app/kestrel-co is taken.' }, 'Workspace taken')
export const LogInWorkspaceTakenDark = { ...LogInWorkspaceTaken, ...dark, name: 'Workspace taken, dark' }
export const LogInWorkspaceReserved = screen('workspace', { name: 'Login', address: 'login', editing: true, slug: 'login-2', slugError: 'office.legan.app/login is reserved.' }, 'Workspace reserved')
export const LogInWorkspaceReservedDark = { ...LogInWorkspaceReserved, ...dark, name: 'Workspace reserved, dark' }
export const LogInWorkspaceAddressShape = screen('workspace', { name: 'Kestrel Co', address: 'kestrel-co', editing: true, slug: '-kestrel', slugError: COPY.slugShape }, 'Workspace address shape')
export const LogInWorkspaceAddressShapeDark = { ...LogInWorkspaceAddressShape, ...dark, name: 'Workspace address shape, dark' }
export const LogInWorkspaceAddressEdited = screen('workspace', { name: 'Kestrel Co', address: 'kestrel-co', editing: true, slug: 'kestrel-co-hanoi' }, 'Workspace address edited')
export const LogInWorkspaceAddressEditedDark = { ...LogInWorkspaceAddressEdited, ...dark, name: 'Workspace address edited, dark' }
export const LogInLink: Story = { ...screen('link', {}, 'Link'), play: withoutHelp }
export const LogInAgain: Story = { ...screen('again', {}, 'Not logged in at an app'), play: withoutHelp }
export const LogInAgainDark = { ...LogInAgain, ...dark, name: 'Not logged in at an app, dark' }
export const LogOutFailed: Story = {
  ...screen('still-in', {}, 'Still logged in'),
  play: async ({ canvasElement }) => {
    const retry = await within(canvasElement).findByRole('link', { name: 'Try again' })
    await expect(retry).toHaveAttribute('href', '/logout')
    await expect(retry).toHaveAttribute('referrerpolicy', 'origin')
    await withoutHelp({ canvasElement })
  },
}
export const LogOutFailedDark = { ...LogOutFailed, ...dark, name: 'Still logged in, dark' }
export const LogInLinkDark = { ...LogInLink, ...dark, name: 'Link, dark' }
export const LogInLinkAsks = screen('link', { email: 'linh@tranadvisory.example' }, 'Link asks')
export const LogInLinkAsksDark = { ...LogInLinkAsks, ...dark, name: 'Link asks, dark' }
export const LogInLinkLongEmail = screen('link', { email: 'nguyen.thi.minh.chau.partner@longfirmname-legal-advisory.com.vn' }, 'Link asks, long email')
export const LogInLinkLongEmailDark = { ...LogInLinkLongEmail, ...dark, name: 'Link asks, long email, dark' }
export const LogInLinkBusy = screen('link', { email: 'linh@tranadvisory.example', busy: true }, 'Link logging in')
export const LogInLinkBusyDark = { ...LogInLinkBusy, ...dark, name: 'Link logging in, dark' }
export const LogInLinkRefused = screen('link', { email: 'linh@tranadvisory.example', error: UNREACHABLE }, 'Link not reached after the press')
export const LogInLinkRefusedDark = { ...LogInLinkRefused, ...dark, name: 'Link not reached after the press, dark' }
export const LogInLinkUnchecked = screen('link', { failed: true }, 'Link not checked')
export const LogInLinkUncheckedDark = { ...LogInLinkUnchecked, ...dark, name: 'Link not checked, dark' }

const reached = (data: unknown) => ({ ok: true as const, status: 200, data })
const unreached = { ok: false as const, status: 0, code: 'network' }
const pressed = {
  openLink: fn<SignInEnv['auth']['openLink']>(),
  verify: fn<SignInEnv['auth']['verify']>(),
  session: fn<SignInEnv['auth']['session']>(),
  leave: fn<SignInEnv['leave']>(),
  replaceAddress: fn<SignInEnv['replaceAddress']>(),
}
const pressedEnv: SignInEnv = {
  auth: { openLink: pressed.openLink, verify: pressed.verify, session: pressed.session, start: async () => unreached, workspace: async () => unreached },
  location: () => ({ pathname: '/login', search: '?mail', hash: '#token=good-token', origin: location.origin }),
  replaceAddress: pressed.replaceAddress,
  leave: pressed.leave,
  now: () => Date.now(),
}
export const LogInLinkPress: Story = {
  name: 'Link logs in on the press alone',
  beforeEach: () => {
    pressed.openLink.mockReset().mockResolvedValueOnce(unreached).mockResolvedValue(reached({ email: 'linh@tranadvisory.example' }))
    pressed.session.mockReset().mockResolvedValue(unreached)
    pressed.verify.mockReset().mockResolvedValueOnce(unreached).mockResolvedValue(reached({ account: { email: 'linh@tranadvisory.example' }, workspace: { slug: 'kestrel-co' } }))
    pressed.leave.mockReset()
    pressed.replaceAddress.mockReset()
  },
  render: () => <Login env={pressedEnv} />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Try again' }))
    const press = await c.findByRole('button', { name: 'Log in' })
    const question = c.getByRole('heading', { name: /^Log in as\s*linh@tranadvisory\.example\?$/ })
    await waitFor(() => expect(question).toHaveFocus())
    await expect(pressed.replaceAddress).toHaveBeenCalledWith('/login?mail')
    await expect(pressed.verify).not.toHaveBeenCalled()
    await userEvent.click(press)
    await expect(await c.findByRole('alert')).toHaveTextContent(UNREACHABLE)
    await expect(pressed.leave).not.toHaveBeenCalled()
    const again = c.getByRole('button', { name: 'Log in' })
    await waitFor(() => expect(again).toHaveFocus())
    await userEvent.click(again)
    await waitFor(() => expect(pressed.leave).toHaveBeenCalledWith('/kestrel-co'))
    await expect(pressed.verify).toHaveBeenLastCalledWith({ token: 'good-token' })
  },
}
const cameFrom = (product: string, docs: string, at: { search: string; origin: string }): Story => ({
  name: `Email, on the way to ${product}`,
  beforeEach: () => { pressed.session.mockReset().mockResolvedValue(unreached) },
  render: () => <Login env={{ ...pressedEnv, location: () => ({ pathname: '/login', hash: '', ...at }) }} />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await waitFor(() => expect(c.getByRole('heading', { name: COPY.emailTitle })).toBeVisible())
    await expect(c.getByText(`You’ll continue to ${product}.`)).toBeVisible()
    await expect(c.getByRole('link', { name: `Learn more about ${product}, opens in a new tab` })).toHaveAttribute('href', 'https://docs.legan.app' + docs)
    await expect(c.getByRole('textbox', { name: 'Email address' })).toHaveFocus()
  },
})
export const LogInToOffice = cameFrom('Office', '/get-started/quickstart', { search: '?app=task', origin: 'https://legan.app' })
export const LogInToOfficeDark = { ...LogInToOffice, ...dark, name: 'Email, on the way to Office, dark' }
export const LogInToFactory = cameFrom('Factory', '/software-factory', { search: '?here', origin: 'https://factory.legan.test' })
const toNoProduct = (name: string, search: string): Story => ({
  name,
  beforeEach: LogInToOffice.beforeEach!,
  render: () => <Login env={{ ...pressedEnv, location: () => ({ pathname: '/login', search, hash: '', origin: 'https://legan.app' }) }} />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await waitFor(() => expect(c.getByRole('heading', { name: COPY.emailTitle })).toBeVisible())
    await expect(c.queryByText(/You’ll continue to/)).toBeNull()
    await expect(c.queryByRole('link', { name: /^Learn more/ })).toBeNull()
  },
})
export const LogInToChoose = toNoProduct('Email, on the way to no product yet', '')
export const LogInToUnknown = toNoProduct('Email, on the way to a product nobody has', '?app=constructor')

const used = { ok: false as const, status: 400, code: 'auth_code_invalid' }
const loggedInAs = (email: string) => reached({ account: { email }, workspace: { slug: 'kestrel-co' } })
const linkFor = (session: AuthResult, opened: AuthResult = reached({ email: 'linh@tranadvisory.example' })) => () => {
  pressed.openLink.mockReset().mockResolvedValue(opened)
  pressed.verify.mockReset().mockResolvedValue(used)
  pressed.session.mockReset().mockResolvedValue(session)
  pressed.leave.mockReset()
}
const emailStepStays = async (canvasElement: HTMLElement) => {
  const email = await within(canvasElement).findByRole('textbox', { name: 'Email address' }, { timeout: 3000 })
  await waitFor(() => expect(email).toHaveFocus())
  document.dispatchEvent(new Event('visibilitychange'))
  await new Promise(done => setTimeout(done, 2500))
  await expect(email).toBeVisible()
  await expect(pressed.leave).not.toHaveBeenCalled()
}
export const LogInLinkUsedMeanwhile: Story = {
  name: 'Link used elsewhere before the press',
  beforeEach: linkFor(unreached),
  render: () => <Login env={pressedEnv} />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Log in' }))
    await waitFor(() => expect(c.getByText(COPY.linkUsed)).toBeVisible(), { timeout: 3000 })
    await waitFor(() => expect(c.getByRole('textbox', { name: 'Email address' })).toHaveFocus())
  },
}
export const LogInLinkUsedOtherAccount: Story = {
  name: 'Link used before the press, logged in with another address',
  beforeEach: linkFor(loggedInAs('mira@kestrel.example')),
  render: () => <Login env={pressedEnv} />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Log in' }))
    await waitFor(() => expect(c.getByText(COPY.linkUsed)).toBeVisible(), { timeout: 3000 })
    await emailStepStays(canvasElement)
  },
}
export const LogInLinkUsedSameAccount: Story = {
  name: 'Link used before the press, logged in with its address',
  beforeEach: linkFor(loggedInAs('linh@tranadvisory.example')),
  render: () => <Login env={pressedEnv} />,
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Log in' }))
    await waitFor(() => expect(pressed.leave).toHaveBeenCalledWith('/kestrel-co'))
  },
}
export const LogInLinkOpenedAgain: Story = {
  name: 'Used link opened while logged in',
  beforeEach: linkFor(loggedInAs('mira@kestrel.example'), used),
  render: () => <Login env={pressedEnv} />,
  play: async () => {
    await waitFor(() => expect(pressed.leave).toHaveBeenCalledWith('/kestrel-co'))
  },
}
export const LogInNextPage: Story = {
  name: 'The page after logging in is one of the workspace',
  beforeEach: linkFor(loggedInAs('linh@tranadvisory.example')),
  render: () => <Login env={{ ...pressedEnv, location: () => ({ pathname: '/login', search: '?next=%2Flogout', hash: '', origin: location.origin }) }} />,
  play: async () => {
    await waitFor(() => expect(pressed.leave).toHaveBeenCalledWith('/kestrel-co'))
  },
}
export const LogInLinkOtherEmail: Story = {
  name: 'Use another email while logged in',
  beforeEach: linkFor(loggedInAs('mira@kestrel.example')),
  render: () => <Login env={pressedEnv} />,
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Use another email' }))
    await emailStepStays(canvasElement)
  },
}

const onTheWay = {
  verify: fn<SignInEnv['auth']['verify']>(),
  workspace: fn<SignInEnv['auth']['workspace']>(),
  leave: fn<SignInEnv['leave']>(),
}
const onTheWayEnv: SignInEnv = {
  auth: { session: async () => unreached, start: async () => reached(null), openLink: async () => unreached, verify: onTheWay.verify, workspace: onTheWay.workspace },
  location: () => ({ pathname: '/login', search: '', hash: '', origin: location.origin }),
  replaceAddress: noop,
  leave: onTheWay.leave,
  now: () => Date.now(),
}
const settled = () => new Promise(done => setTimeout(done, 100))
const comeBack = () => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
export const LogInHoldsWhileLeaving: Story = {
  name: 'Buttons stay busy until the page is gone',
  beforeEach: () => {
    onTheWay.verify.mockReset().mockResolvedValueOnce(loggedInAs('linh@tranadvisory.example')).mockResolvedValue(reached({ account: { email: 'linh@tranadvisory.example' }, workspace: null }))
    onTheWay.workspace.mockReset().mockResolvedValueOnce(unreached).mockResolvedValue(loggedInAs('linh@tranadvisory.example'))
    onTheWay.leave.mockReset()
  },
  render: () => <Login env={onTheWayEnv} />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.type(await c.findByRole('textbox', { name: 'Email address' }), 'linh@tranadvisory.example{Enter}')
    await userEvent.type(await c.findByRole('textbox', { name: 'Sign-in code' }), '123456')
    await waitFor(() => expect(onTheWay.leave).toHaveBeenCalledTimes(1))
    await settled()
    await expect(c.getByRole('button', { name: /Checking…$/ })).toBeVisible()
    await userEvent.keyboard('{Enter}')
    await expect(onTheWay.verify).toHaveBeenCalledTimes(1)
    comeBack()
    await userEvent.click(await c.findByRole('button', { name: 'Continue' }))
    await userEvent.type(await c.findByRole('textbox', { name: 'Workspace name' }), 'Tran Advisory{Enter}')
    await waitFor(() => expect(c.getByText(UNREACHABLE)).toBeVisible())
    await userEvent.click(c.getByRole('button', { name: 'Create workspace' }))
    await waitFor(() => expect(onTheWay.leave).toHaveBeenCalledTimes(2))
    await settled()
    await expect(c.getByRole('button', { name: /Creating…$/ })).toBeVisible()
    await userEvent.type(c.getByRole('textbox', { name: 'Workspace name' }), '{Enter}')
    await expect(onTheWay.workspace).toHaveBeenCalledTimes(2)
    comeBack()
    await expect(await c.findByRole('button', { name: 'Create workspace' })).toBeVisible()
  },
}
const cutShort = createAuthApi({ fetch: async () => new Response('') })
export const LogInWorkspaceAnswerLost: Story = {
  name: 'Workspace, the answer arrives without its content',
  beforeEach: () => {
    onTheWay.verify.mockReset().mockResolvedValue(reached({ account: { email: 'linh@tranadvisory.example' }, workspace: null }))
    onTheWay.leave.mockReset()
  },
  render: () => <Login env={{ ...onTheWayEnv, auth: { ...onTheWayEnv.auth, workspace: cutShort.workspace } }} />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.type(await c.findByRole('textbox', { name: 'Email address' }), 'linh@tranadvisory.example{Enter}')
    await userEvent.type(await c.findByRole('textbox', { name: 'Sign-in code' }), '123456')
    const name = await c.findByRole('textbox', { name: 'Workspace name' })
    await userEvent.type(name, 'Tran Advisory{Enter}')
    await waitFor(() => expect(c.getByText(UNREACHABLE)).toBeVisible())
    await expect(name).toHaveValue('Tran Advisory')
    await expect(c.getByRole('button', { name: 'Create workspace' })).toBeEnabled()
    await expect(onTheWay.leave).not.toHaveBeenCalled()
  },
}

function DemoPage({ path }: { path: string }) {
  useState(() => {
    reset()
    resetAuth()
    update(s => ({ session: { ...s.session, signedIn: false } }))
    navigate(path, { replace: true })
  })
  return <Auth />
}

export const LogInDemoReturning: Story = {
  name: 'Demo, returning account by code',
  render: () => <DemoPage path="/login" />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const email = await c.findByRole('textbox', { name: 'Email address' })
    await waitFor(() => expect(email).toHaveFocus())
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(c.getByText(COPY.emailMissing)).toBeVisible())
    await expect(email).toHaveAttribute('aria-invalid', 'true')
    await userEvent.type(email, 'linh@tranadvisory.example{Enter}')
    const code = await c.findByRole('textbox', { name: 'Sign-in code' }, { timeout: 3000 })
    await waitFor(() => expect(code).toHaveFocus())
    await expect(code).toHaveAttribute('autocomplete', 'one-time-code')
    await expect(c.getByRole('button', { name: /Resend code in (1 min|\d+s)/ })).toBeDisabled()
    await userEvent.keyboard('000000')
    await expect(await c.findByText(verifyMessage({ code: 'auth_code_invalid' }), {}, { timeout: 3000 })).toBeVisible()
    await expect(code).toHaveAttribute('aria-invalid', 'true')
    await userEvent.click(c.getByRole('button', { name: 'Use code' }))
  },
}

export const LogInDemoNewAccount: Story = {
  name: 'Demo, new account with a taken address',
  render: () => <DemoPage path="/signup" />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.type(await c.findByRole('textbox', { name: 'Email address' }), 'ada@kestrel.example{Enter}')
    await c.findByRole('textbox', { name: 'Sign-in code' }, { timeout: 3000 })
    await userEvent.click(c.getByRole('button', { name: 'Use code' }))
    const name = await c.findByRole('textbox', { name: 'Workspace name' }, { timeout: 3000 })
    await waitFor(() => expect(name).toHaveFocus())
    await userEvent.type(name, 'Kestrel Co')
    await expect(c.getByText('office.legan.app/kestrel-co')).toBeVisible()
    await userEvent.keyboard('{Enter}')
    const address = await c.findByRole('textbox', { name: 'Workspace address' }, { timeout: 3000 })
    await waitFor(() => expect(address).toHaveValue('kestrel-co-2'))
    await expect(c.getByText('office.legan.app/kestrel-co is taken.')).toBeVisible()
    await expect(address).toHaveFocus()
  },
}

function otherTab() {
  const session = fn<SignInEnv['auth']['session']>()
  const leave = fn<SignInEnv['leave']>()
  const refuse = async () => ({ ok: false as const, status: 401, code: 'unauthenticated' })
  const env: SignInEnv = {
    auth: { session, openLink: refuse, start: refuse, verify: refuse, workspace: refuse },
    location: () => ({ pathname: '/login', search: '?here&next=%2Fkestrel-co%2Finbox', hash: '', origin: location.origin }),
    replaceAddress: noop,
    leave,
    now: () => Date.now(),
  }
  const signedOut = () => session.mockReset().mockImplementation(refuse)
  const signedIn = () => session.mockResolvedValue({ ok: true, status: 200, data: { account: { email: 'linh@tranadvisory.example' }, workspace: { slug: 'kestrel-co' } } })
  return { env, session, leave, signedOut, signedIn }
}

const soon = otherTab()
export const LogInOtherTabSoon: Story = {
  name: 'Signed in by another tab a moment later',
  beforeEach: () => {
    soon.signedOut()
    soon.leave.mockClear()
  },
  render: () => <Login env={soon.env} />,
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole('textbox', { name: 'Email address' })
    await waitFor(() => expect(soon.session).toHaveBeenCalledTimes(1))
    await expect(soon.leave).not.toHaveBeenCalled()
    soon.signedIn()
    await waitFor(() => expect(soon.leave).toHaveBeenCalledWith('/kestrel-co/inbox'), { timeout: 5000 })
  },
}

const later = otherTab()
export const LogInOtherTabLater: Story = {
  name: 'Signed in by another tab while this one was hidden',
  beforeEach: () => {
    later.signedOut()
    later.leave.mockClear()
  },
  render: () => <Login env={later.env} />,
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole('textbox', { name: 'Email address' })
    await waitFor(() => expect(later.session).toHaveBeenCalledTimes(2), { timeout: 5000 })
    await expect(later.leave).not.toHaveBeenCalled()
    later.signedIn()
    document.dispatchEvent(new Event('visibilitychange'))
    await waitFor(() => expect(later.leave).toHaveBeenCalledWith('/kestrel-co/inbox'))
  },
}
const plainEnv: SignInEnv = { ...pressedEnv, auth: { ...pressedEnv.auth, session: async () => unreached }, location: () => ({ pathname: '/login', search: '', hash: '', origin: location.origin }) }
export const SignUpToOffice: Story = {
  name: 'Sign up on the way to Office',
  render: () => <Login env={{ ...plainEnv, location: () => ({ ...plainEnv.location(), pathname: '/signup', search: '?app=task&next=%2Fapp%2Finbox' }) }} />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(c.getByRole('heading', { name: COPY.signupTitle })).toBeVisible()
    await expect(c.getByRole('link', { name: 'Log in' })).toHaveAttribute('href', '/login?app=task&next=%2Fapp%2Finbox')
    await expect(c.getByRole('button', { name: 'Sign up with email' })).toBeVisible()
    await expect(c.queryByText('Last used')).toBeNull()
  },
}
export const SignUpToOfficeDark = { ...SignUpToOffice, ...dark, name: 'Sign up on the way to Office, dark' }

export const LogInLastUsed: Story = {
  ...screen('email', { lastMethod: 'email', onGoogle: noop }, 'Last used, email'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(c.getByText('Last used')).toBeVisible()
    await expect(c.getByRole('button', { name: 'Continue with email' })).toHaveAccessibleDescription('Last used')
    await expect(c.getByRole('button', { name: 'Continue with Google' })).not.toHaveAccessibleDescription()
  },
}
export const LogInLastUsedDark = { ...LogInLastUsed, ...dark, name: 'Last used, email, dark' }

const REMEMBERED = 'legan.last-sign-in'
const remembered = () => {
  localStorage.setItem(REMEMBERED, 'email')
  return () => localStorage.removeItem(REMEMBERED)
}
export const LogInRemembered: Story = {
  name: 'One way to log in, remembered',
  beforeEach: remembered,
  render: () => <Login env={{ ...plainEnv, methodKey: REMEMBERED }} />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Help' }))
    await waitFor(() => expect(c.getByText(COPY.remembers)).toBeVisible())
    await expect(c.getByRole('button', { name: 'Forget last sign-in method' })).toBeVisible()
    await expect(c.queryByText('Last used')).toBeNull()
    await expect(c.queryByText(SPAM)).toBeNull()
  },
}
export const LogInRememberedDark = { ...LogInRemembered, ...dark, name: 'One way to log in, remembered, dark' }
export const LogInForgotten: Story = {
  ...LogInRemembered,
  name: 'One way to log in, forgotten',
  play: async context => {
    await LogInRemembered.play!(context)
    const c = within(context.canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'Forget last sign-in method' }))
    await waitFor(() => expect(c.queryByRole('button', { name: 'Help' })).toBeNull())
    await expect(localStorage.getItem(REMEMBERED)).toBeNull()
    await expect(c.getByRole('textbox', { name: 'Email address' })).toHaveFocus()
  },
}

const tagged = () => {
  const tag = document.createElement('meta')
  tag.name = 'legan-legal'
  tag.content = 'on'
  document.head.append(tag)
  return () => tag.remove()
}
const footer = (canvasElement: HTMLElement) => within(canvasElement).getByRole('contentinfo')
export const LogInLegalLinks: Story = {
  name: 'Privacy and Terms are open',
  beforeEach: tagged,
  render: () => <Login env={plainEnv} />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const email = await c.findByRole('textbox', { name: 'Email address' })
    for (const [name, href] of [['Privacy', 'https://legan.app/privacy'], ['Terms', 'https://legan.app/terms']] as const) {
      const link = c.getByRole('link', { name: `${name}, opens in a new tab` })
      await waitFor(() => expect(link).toBeVisible())
      await expect(link).toHaveTextContent(name)
      await expect(link).toHaveAttribute('href', href)
      await expect(link).toHaveAttribute('target', '_blank')
      await expect(link).toHaveAttribute('rel', 'noreferrer')
      await expect(footer(canvasElement)).toContainElement(link)
    }
    await expect(footer(canvasElement)).not.toContainElement(email)
    await withoutHelp({ canvasElement })
  },
}
export const LogInLegalLinksDark = { ...LogInLegalLinks, ...dark, name: 'Privacy and Terms are open, dark' }
export const LogInLegalLinksHeld: Story = {
  name: 'Privacy and Terms are held',
  render: () => <Login env={plainEnv} />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const email = await c.findByRole('textbox', { name: 'Email address' })
    await expect(c.queryByRole('link', { name: /Privacy|Terms/ })).toBeNull()
    await expect(footer(canvasElement)).not.toContainElement(email)
    await withoutHelp({ canvasElement })
  },
}
const behindEnv: SignInEnv = { ...plainEnv, location: () => ({ pathname: '/login', search: '?here', hash: '', origin: location.origin }), wasBehind: () => true }
export const LogInAfterSomethingStayed: Story = {
  name: 'After a logout that may have left something',
  render: () => <Login env={behindEnv} />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await waitFor(() => expect(c.getByText(COPY.mayBeLeft)).toBeVisible())
    await expect(c.getByRole('textbox', { name: 'Email address' })).toHaveFocus()
  },
}
export const LogInAfterSomethingStayedDark = { ...LogInAfterSomethingStayed, ...dark, name: 'After a logout that may have left something, dark' }

const officeLogin = () => ({ pathname: '/login', search: '?app=task', hash: '', origin: 'https://legan.app' })
const tryAgainEnv = () => {
  let page: 'still-in' | null = 'still-in'
  let behind = true
  const env: SignInEnv = {
    ...behindEnv,
    shows: () => page,
    wasBehind: () => {
      const said = behind
      behind = false
      return said
    },
  }
  return { env, loadsLogin: () => { page = null } }
}
function LoadsTwice() {
  const [{ env }] = useState(tryAgainEnv)
  const [loads, setLoads] = useState(0)
  const atOffice: SignInEnv = { ...env, shows: () => null, location: officeLogin }
  return <><Login key={loads} env={atOffice} /><Button onClick={() => setLoads(n => n + 1)}>Load again</Button></>
}
export const LogInWarnsOnceThenNamesTheProduct: Story = {
  name: 'After a logout that may have left something, then loaded again',
  render: () => <LoadsTwice />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const product = 'You’ll continue to Office.'
    await waitFor(() => expect(c.getByText(COPY.mayBeLeft)).toBeVisible())
    await expect(c.queryByText(product), 'the warning stands alone').toBeNull()
    await userEvent.click(c.getByRole('button', { name: 'Load again' }))
    await waitFor(() => expect(c.getByText(product)).toBeVisible())
    await expect(c.queryByText(COPY.mayBeLeft)).toBeNull()
  },
}
function LogsOutAgain() {
  const [{ env, loadsLogin }] = useState(tryAgainEnv)
  const [loads, setLoads] = useState(0)
  const follow = (event: MouseEvent) => {
    if (!(event.target as Element).closest('a[href="/logout"]')) return
    event.preventDefault()
    loadsLogin()
    setLoads(n => n + 1)
  }
  return <div onClickCapture={follow}><Login key={loads} env={env} /></div>
}
export const LogInAfterASecondLogout: Story = {
  name: 'After a second logout, when the first did not reach the server',
  render: () => <LogsOutAgain />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const again = await c.findByRole('link', { name: 'Try again' })
    await expect(c.queryByText(COPY.mayBeLeft)).toBeNull()
    await userEvent.click(again)
    await waitFor(() => expect(c.getByText(COPY.mayBeLeft)).toBeVisible())
  },
}

export const LogInCodeOffline: Story = {
  name: 'Code, continue after reconnecting',
  beforeEach: () => {
    onTheWay.verify.mockReset().mockResolvedValueOnce(unreached).mockResolvedValue({ ok: false, status: 400, code: 'auth_code_invalid' })
  },
  render: () => <Login env={onTheWayEnv} />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.type(await c.findByRole('textbox', { name: 'Email address' }), 'linh@tranadvisory.example{Enter}')
    const input = await c.findByRole('textbox', { name: 'Sign-in code' })
    await userEvent.type(input, '123456')
    await expect(await c.findByText(UNREACHABLE)).toBeVisible()
    await expect(input).toHaveValue('123456')
    await expect(c.getByRole('button', { name: 'Continue' })).toBeEnabled()
    await expect(onTheWay.verify).toHaveBeenCalledTimes(1)
  },
}
export const LogInCodeOfflineDark: Story = { ...LogInCodeOffline, ...dark, name: 'Code, continue after reconnecting, dark' }

export const LogInCodeRetry: Story = {
  ...LogInCodeOffline,
  name: 'Code, one check on Continue',
  play: async context => {
    await LogInCodeOffline.play!(context)
    const c = within(context.canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'Continue' }))
    await expect(await c.findByText(verifyMessage({ code: 'auth_code_invalid' }))).toBeVisible()
    await expect(c.queryByRole('button', { name: 'Continue' })).toBeNull()
    await userEvent.keyboard('{Enter}')
    await expect(onTheWay.verify).toHaveBeenCalledTimes(2)
    await expect(onTheWay.verify).toHaveBeenLastCalledWith({ email: 'linh@tranadvisory.example', code: '123456' }, 'once')
  },
}

const studio = { id: 'studio', workspace: 'Studio', role: 'Member', inviter: 'Sam', ends: '2027-01-15' } as const
const library = { ...studio, id: 'library', workspace: 'Library', role: 'Admin', inviter: null } as const
const openInvitations = { invitations: [studio], name: null }
type Invites = ReturnType<NonNullable<SignInEnv['auth']['invitations']>>
const reply = fn<Invites['answer']>()
const go = fn<SignInEnv['leave']>()
const signOut = fn<NonNullable<SignInEnv['auth']['signOut']>>()
const offered = (name: string, data: Awaited<ReturnType<Invites['list']>> = openInvitations): Story => ({
  name,
  beforeEach: () => {
    signOut.mockReset().mockResolvedValue({ ok: true, status: 204, data: null })
    reply.mockReset().mockResolvedValue({ status: 'accepted', slug: 'studio' })
    go.mockReset()
  },
  render: () => <Login env={{ ...plainEnv, leave: go, auth: {
    ...plainEnv.auth,
    signOut,
    session: async () => reached({ account: { id: 'acct_1', email: 'linh@tranadvisory.example' }, signIn: 'page', workspace: null }),
    invitations: () => ({ list: async () => data, answer: reply }),
  } }} />,
})

export const LogInJoin: Story = {
  ...offered('Join a workspace'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const field = await c.findByRole('textbox', { name: 'Your name' })
    await expect(field).toHaveFocus()
    await expect(field).toHaveValue('')
    await expect(c.getByText(/invited you as a Member/)).toHaveTextContent('Sam invited you as a Member.')
    await expect(c.getByText('linh@tranadvisory.example')).toBeVisible()
  },
}
export const LogInJoinDark = { ...LogInJoin, ...dark, name: 'Join a workspace, dark' }
export const LogInJoinWithFactory: Story = {
  ...offered('Join as a Member with Factory', { invitations: [{ ...studio, factory: true }], name: null }),
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText(/invited you as/)).toHaveTextContent('Sam invited you as a Member with Factory.')
  },
}
export const LogInInvitations = offered('Choose an invitation', { invitations: [studio, library], name: 'Linh' })
export const LogInJoinAdmin: Story = {
  ...LogInInvitations, name: 'Join as an Admin',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: /Library/ }))
    await expect(c.getByText('You’re invited as an Admin.')).toBeVisible()
    await expect(c.getByRole('textbox', { name: 'Your name' })).toHaveValue('Linh')
  },
}
export const LogInJoining: Story = {
  ...offered('Joining once'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.type(await c.findByRole('textbox', { name: 'Your name' }), ' Linh  Tran {Enter}{Enter}')
    await waitFor(() => expect(go).toHaveBeenCalledWith('/studio'))
    await expect(reply).toHaveBeenCalledTimes(1)
    await expect(reply).toHaveBeenCalledWith('studio', { accept: true, name: 'Linh Tran' })
  },
}
export const LogInJoinName: Story = {
  ...offered('Enter your name'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const field = await c.findByRole('textbox', { name: 'Your name' })
    for (const [name, issue] of [[' ', 'Enter your name.'], ['x'.repeat(65), COPY.nameLong], ['a@b', 'Use a name without @.']] as const) {
      await userEvent.clear(field)
      await userEvent.type(field, name + '{Enter}')
      await expect(c.getByText(issue)).toBeVisible()
      await expect(field).toHaveFocus()
    }
    await expect(reply).not.toHaveBeenCalled()
  },
}
export const LogInJoinRefused: Story = {
  ...offered('Choose another name'),
  play: async ({ canvasElement }) => {
    reply.mockResolvedValueOnce({ status: 'invalid', message: 'Choose another name.' })
    const c = within(canvasElement)
    await userEvent.type(await c.findByRole('textbox', { name: 'Your name' }), 'Linh{Enter}')
    await expect(await c.findByText('Choose another name.')).toBeVisible()
  },
}
export const LogInNextInvitation: Story = {
  ...LogInInvitations, name: 'Next invitation',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    reply.mockResolvedValue({ status: 'declined' })
    await userEvent.click(await c.findByRole('button', { name: /Library/ }))
    await userEvent.dblClick(c.getByRole('button', { name: 'Decline' }))
    await expect(await c.findByRole('heading', { name: 'Join Studio' })).toBeVisible()
    await expect(reply).toHaveBeenCalledTimes(1)
    await expect(reply).toHaveBeenCalledWith('library', { accept: false })
  },
}
export const LogInInvitationEnded: Story = {
  ...offered('Ask for a new invitation'),
  play: async ({ canvasElement }) => {
    reply.mockResolvedValueOnce({ status: 'ended' })
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Decline' }))
    await expect(await c.findByRole('alert')).toHaveTextContent('Ask for a new one.')
    await expect(c.getByRole('textbox', { name: 'Workspace name' })).toHaveFocus()
  },
}
export const LogInOwnWorkspace: Story = {
  ...offered('Create your own workspace'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Create a workspace' }))
    await expect(c.getByRole('textbox', { name: 'Workspace name' })).toHaveFocus()
    await expect(reply).not.toHaveBeenCalled()
    await userEvent.click(c.getByRole('button', { name: 'Use another email' }))
    await waitFor(() => expect(go).toHaveBeenCalledWith('/logout?ended'))
    await expect(signOut).toHaveBeenCalledWith('acct_1', 'page')
  },
}
export const LogInAnotherAddress: Story = {
  ...offered('Use another email'),
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Use another email' }))
    await waitFor(() => expect(go).toHaveBeenCalledWith('/logout?ended'))
    await expect(signOut).toHaveBeenCalledWith('acct_1', 'page')
    await expect(reply).not.toHaveBeenCalled()
  },
}
export const LogInSwitchRetry: Story = {
  ...offered('Try switching email again', null),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    signOut.mockResolvedValueOnce(unreached)
    await userEvent.click(await c.findByRole('button', { name: 'Use another email' }))
    const retry = await c.findByRole('button', { name: 'Try again' })
    await expect(go).not.toHaveBeenCalled()
    await userEvent.click(retry)
    await waitFor(() => expect(go).toHaveBeenCalledWith('/logout?ended'))
    await expect(signOut).toHaveBeenCalledTimes(2)
  },
}
const setupAlone = (name: string, data: null | typeof openInvitations): Story => ({
  ...offered(name, data),
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByRole('textbox', { name: 'Workspace name' })).toHaveFocus()
  },
})
export const LogInNoInvitations = setupAlone('No open invitations', { invitations: [], name: null })
export const LogInSetupOffline = setupAlone('Workspace setup while invitations are unreachable', null)

const signedIn = (name: string, inbox: Awaited<ReturnType<Invites['list']>> | undefined): Story => ({
  name,
  beforeEach: () => {
    reply.mockReset().mockResolvedValue({ status: 'declined' })
    go.mockReset()
  },
  render: () => <Invitations email="linh@tranadvisory.example" answer={reply} inbox={inbox} onChangeEmail={noop} onRetry={noop} leave={go} />,
})
export const InvitationsEmpty = signedIn('No invitations', { name: null, invitations: [] })
export const InvitationsLoading = signedIn('Loading invitations', undefined)
export const InvitationsRetry = signedIn('Try loading invitations again', null)
export const InvitationsOpen = signedIn('Open invitations', { name: 'Linh', invitations: [studio, library] })
export const InvitationsJoin = signedIn('Join from Invitations', { name: 'Linh', invitations: [studio] })

async function heldEnter(target: HTMLElement) {
  await expect(target).toHaveFocus()
  await expect(await fireEvent.keyDown(target, { key: 'Enter', repeat: true })).toBe(false)
}

export const InvitationKeyboard: Story = {
  ...InvitationsOpen, name: 'Choose and decline invitations one at a time with Enter',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const studio = c.getByRole('button', { name: /Studio/ })
    studio.focus()
    await heldEnter(studio)
    await userEvent.keyboard('{Enter}')
    await heldEnter(await c.findByRole('textbox', { name: 'Your name' }))
    await expect(reply).not.toHaveBeenCalled()
    c.getByRole('button', { name: 'Decline' }).focus()
    await userEvent.keyboard('{Enter}')
    await heldEnter(await c.findByRole('heading', { name: 'Join Library' }))
    await userEvent.keyboard('{Enter}')
    await expect(reply).toHaveBeenCalledTimes(1)
    await expect(reply).toHaveBeenCalledWith('studio', { accept: false })
  },
}

export const InvitationDeclineRetry: Story = {
  ...InvitationsJoin, name: 'Retry a decline with a fresh press of Enter',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const decline = c.getByRole('button', { name: 'Decline' })
    decline.focus()
    for (const status of ['failed', 'busy'] as const) {
      reply.mockResolvedValueOnce({ status })
      await userEvent.keyboard('{Enter}')
      await waitFor(() => expect(c.getByRole('alert')).toHaveTextContent(status === 'busy' ? /Workspace busy/ : /Couldn’t send your answer/))
      await heldEnter(decline)
      await expect(reply).toHaveBeenLastCalledWith('studio', { accept: false })
    }
    await expect(reply).toHaveBeenCalledTimes(2)
  },
}

export const InvitationsNotice: Story = {
  name: 'An invitation after sign-in',
  render: () => <OverlayHost><Button onClick={() => void invitationNotice({ invited: true }, { list: async () => openInvitations, answer: reply })}>Show invitation</Button></OverlayHost>,
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Show invitation' }))
    const view = await within(canvasElement.ownerDocument.body).findByRole('button', { name: 'View' })
    await waitFor(() => expect(view).toBeVisible())
  },
}
export const LogInJoinRetry: Story = {
  ...offered('Try joining again'),
  play: async ({ canvasElement }) => {
    reply.mockResolvedValueOnce({ status: 'failed' })
    const c = within(canvasElement)
    await userEvent.type(await c.findByRole('textbox', { name: 'Your name' }), 'Linh{Enter}')
    await expect(await c.findByRole('alert')).toHaveTextContent('Couldn’t send your answer. Try again.')
    await expect(c.getByRole('textbox', { name: 'Your name' })).toHaveFocus()
  },
}
export const LogInJoinExpired: Story = {
  ...offered('Sign in again to join'),
  render: () => <Login env={{ ...onTheWayEnv, leave: go, auth: {
    ...onTheWayEnv.auth,
    verify: async () => reached({ account: { id: 'acct_1', email: 'linh@tranadvisory.example' }, workspace: null }),
    invitations: () => ({ list: async () => openInvitations, answer: reply }),
  } }} />,
  play: async ({ canvasElement }) => {
    reply.mockResolvedValueOnce({ status: 'expired' })
    const c = within(canvasElement)
    await userEvent.type(await c.findByRole('textbox', { name: 'Email address' }), 'linh@tranadvisory.example{Enter}')
    await userEvent.type(await c.findByRole('textbox', { name: 'Sign-in code' }), '123456')
    await userEvent.type(await c.findByRole('textbox', { name: 'Your name' }), 'Linh{Enter}')
    await expect(await c.findByText(COPY.sessionExpired)).toBeVisible()
    await expect(c.getByRole('textbox', { name: 'Email address' })).toHaveFocus()
  },
}
export const LogInSetupAccount: Story = {
  ...LogInJoinExpired, name: 'Sign in again when workspace setup expires after declining',
  play: async ({ canvasElement }) => {
    reply.mockResolvedValueOnce({ status: 'declined' })
    onTheWay.workspace.mockReset().mockResolvedValue({ ok: false, status: 401, code: 'unauthenticated' })
    const c = within(canvasElement)
    await userEvent.type(await c.findByRole('textbox', { name: 'Email address' }), 'linh@tranadvisory.example{Enter}')
    await userEvent.type(await c.findByRole('textbox', { name: 'Sign-in code' }), '123456')
    await userEvent.click(await c.findByRole('button', { name: 'Decline' }))
    await expect(reply).toHaveBeenCalledWith('studio', { accept: false })
    await userEvent.type(await c.findByRole('textbox', { name: 'Workspace name' }), 'Tran Advisory{Enter}')
    await expect(onTheWay.workspace).toHaveBeenCalledWith({ name: 'Tran Advisory' }, 'acct_1')
    await expect(await c.findByText(COPY.sessionExpired)).toBeVisible()
    await expect(c.getByRole('textbox', { name: 'Email address' })).toHaveFocus()
    await expect(go).not.toHaveBeenCalled()
  },
}
export const LogInJoinEnded: Story = {
  ...LogInInvitations, name: 'Ask for another invitation and continue',
  play: async ({ canvasElement }) => {
    reply.mockResolvedValueOnce({ status: 'ended' })
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: /Studio/ }))
    await userEvent.click(c.getByRole('button', { name: 'Join' }))
    await expect(await c.findByRole('alert')).toHaveTextContent('Ask for a new one.')
    await expect(c.getByRole('heading', { name: 'Join Library' })).toHaveFocus()
  },
}
export const InvitationReplaced: Story = {
  ...InvitationsJoin, name: 'Review a replacement invitation',
  render: () => <Invitations email="linh@tranadvisory.example" answer={reply} inbox={{ ...openInvitations, name: 'Linh' }}
    list={async () => ({ name: 'Linh', invitations: [{ ...studio, id: 'replacement', role: 'Admin' }] })}
    onChangeEmail={noop} onRetry={noop} leave={go} />,
  play: async ({ canvasElement }) => {
    reply.mockResolvedValueOnce({ status: 'ended' })
    const c = within(canvasElement)
    await heldEnter(c.getByRole('textbox', { name: 'Your name' }))
    await userEvent.keyboard('{Enter}')
    await expect(await c.findByRole('alert')).toHaveTextContent('Review the new one')
    await expect(c.queryByText(/Ask for a new one/)).toBeNull()
    await expect(c.getByText(/invited you as an Admin/)).toBeVisible()
    await heldEnter(c.getByRole('heading', { name: 'Join Studio' }))
    await userEvent.keyboard('{Enter}')
    await expect(reply).toHaveBeenCalledTimes(1)
    await expect(reply).toHaveBeenCalledWith('studio', { accept: true, name: 'Linh' })
  },
}
export const LogInDeclined: Story = {
  ...offered('Workspace setup after declining'),
  play: async ({ canvasElement }) => {
    reply.mockResolvedValueOnce({ status: 'declined' })
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Decline' }))
    await expect(await c.findByRole('textbox', { name: 'Workspace name' })).toHaveFocus()
    await expect(c.queryByRole('alert')).toBeNull()
  },
}
export const InvitationsDeclined: Story = {
  ...InvitationsJoin, name: 'No more invitations',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'Decline' }))
    await expect(await c.findByRole('heading', { name: 'No invitations' })).toHaveFocus()
    await expect(c.getByRole('button', { name: 'Use another email' })).toBeVisible()
  },
}
export const LogInJoinBusy: Story = {
  ...offered('Join a busy workspace'),
  play: async ({ canvasElement }) => {
    reply.mockResolvedValueOnce({ status: 'busy' })
    const c = within(canvasElement)
    const field = await c.findByRole('textbox', { name: 'Your name' })
    await userEvent.type(field, 'Linh{Enter}')
    await expect(await c.findByRole('alert')).toHaveTextContent(/^Workspace busy\. Try again\.$/)
    await expect(field).toHaveValue('Linh')
    await expect(field).toHaveFocus()
    await expect(c.getByRole('button', { name: 'Join' })).toBeEnabled()
  },
}
export const LogInJoinBusyRetry: Story = {
  ...offered('Join after a busy workspace becomes available', { invitations: [library, studio], name: null }),
  play: async ({ canvasElement }) => {
    reply.mockResolvedValueOnce({ status: 'busy' })
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: /Studio/ }))
    const field = c.getByRole('textbox', { name: 'Your name' })
    const typed = ' Linh  Tran '
    const answer = { accept: true, name: 'Linh Tran' }
    await userEvent.type(field, typed)
    await userEvent.click(c.getByRole('button', { name: 'Join' }))
    await expect(await c.findByRole('alert')).toHaveTextContent(/^Workspace busy\. Try again\.$/)
    await expect(c.getByRole('heading', { name: 'Join Studio' })).toBeVisible()
    await expect(field).toHaveValue(typed)
    await expect(field).toHaveFocus()
    await expect(field).toBeEnabled()
    await expect(field).not.toHaveAttribute('readonly')
    await expect(c.getByRole('button', { name: 'Join' })).toBeEnabled()
    await expect(reply).toHaveBeenCalledTimes(1)
    await expect(reply).toHaveBeenCalledWith('studio', answer)
    await expect(go).not.toHaveBeenCalled()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(go).toHaveBeenCalledWith('/studio'))
    await expect(go).toHaveBeenCalledTimes(1)
    await expect(reply).toHaveBeenCalledTimes(2)
    await expect(reply).toHaveBeenLastCalledWith('studio', answer)
    await expect(c.queryByRole('alert')).toBeNull()
  },
}

function returningToSetup(join: boolean): Story {
  const tab = otherTab()
  return {
    name: join ? 'Another account signs in while joining' : 'Signed out elsewhere during workspace setup',
    beforeEach: () => {
      tab.session.mockReset().mockResolvedValue(reached({ account: { id: 'acct_1', email: 'linh@tranadvisory.example' }, workspace: null }))
      tab.leave.mockClear()
    },
    render: () => <Login env={{ ...tab.env, auth: {
      ...tab.env.auth,
      invitations: () => ({ list: async () => join ? openInvitations : { name: null, invitations: [] }, answer: reply }),
    } }} />,
    play: async ({ canvasElement }) => {
      const c = within(canvasElement)
      const field = await c.findByRole('textbox', { name: join ? 'Your name' : 'Workspace name' })
      await userEvent.type(field, 'Private')
      tab.session.mockClear()
      document.dispatchEvent(new Event('visibilitychange'))
      await waitFor(() => expect(tab.session).toHaveBeenCalled())
      await expect(field).toHaveValue('Private')
      if (join) {
        tab.session.mockResolvedValue(reached({ account: { id: 'acct_2' }, workspace: { slug: 'another' } }))
        document.dispatchEvent(new Event('visibilitychange'))
      } else {
        tab.signedOut()
        comeBack()
      }
      await expect(await c.findByText(COPY.sessionExpired)).toBeVisible()
      if (join) await new Promise(done => setTimeout(done, 2500))
      await expect(c.getByRole('textbox', { name: 'Email address' })).toHaveValue('')
      await expect(c.queryByText('linh@tranadvisory.example')).toBeNull()
      await expect(c.queryByRole('heading', { name: 'Join Studio' })).toBeNull()
      await expect(tab.leave).not.toHaveBeenCalled()
    },
  }
}

export const LogInJoinAccountChanged = returningToSetup(true)
export const LogInSetupSignedOut = returningToSetup(false)

function lateDecision(result: Awaited<ReturnType<Invites['answer']>>): Story {
  const tab = otherTab()
  return {
    name: result.status === 'accepted' ? 'Another account starts setup before joining finishes' : 'A late sign-out leaves the next account’s draft alone',
    beforeEach: () => {
      tab.session.mockReset().mockResolvedValue(reached({ account: { id: 'acct_1' }, workspace: null }))
      tab.leave.mockClear()
    },
    render: () => <Login env={{ ...tab.env, auth: {
      ...tab.env.auth,
      invitations: id => ({ list: async () => id === 'acct_1' ? openInvitations : { name: null, invitations: [] }, answer: reply }),
    } }} />,
    play: async ({ canvasElement }) => {
      const c = within(canvasElement)
      const pending = Promise.withResolvers<Awaited<ReturnType<Invites['answer']>>>()
      reply.mockReset().mockReturnValue(pending.promise)
      await userEvent.type(await c.findByRole('textbox', { name: 'Your name' }), 'Linh{Enter}')
      await expect(reply).toHaveBeenCalledTimes(1)
      tab.session.mockResolvedValue(reached({ account: { id: 'acct_2', email: 'jo@example.test' }, workspace: null }))
      document.dispatchEvent(new Event('visibilitychange'))
      await c.findByText(COPY.sessionExpired)
      document.dispatchEvent(new Event('visibilitychange'))
      const field = await c.findByRole('textbox', { name: 'Workspace name' })
      await userEvent.type(field, 'New workspace')
      pending.resolve(result)
      await settled()
      await expect(tab.leave).not.toHaveBeenCalled()
      await expect(field).toHaveFocus()
      await expect(field).toHaveValue('New workspace')
    },
  }
}

export const LogInLateAcceptance = lateDecision({ status: 'accepted', slug: 'studio' })
export const LogInLateExpiry = lateDecision({ status: 'expired' })

function pendingInvitations(name: string, result: Awaited<ReturnType<Invites['list']>>, listFirst = false): Story {
  const tab = otherTab()
  let inbox: PromiseWithResolvers<Awaited<ReturnType<Invites['list']>>>
  return {
    name,
    beforeEach: () => {
      inbox = Promise.withResolvers()
      tab.session.mockReset().mockResolvedValue(reached({ account: { id: 'acct_1', email: 'linh@tranadvisory.example' }, workspace: null }))
    },
    render: () => <Login env={{ ...tab.env, auth: {
      ...tab.env.auth,
      invitations: id => ({ list: async () => id === 'acct_1' ? inbox.promise : { name: null, invitations: [] }, answer: reply }),
    } }} />,
    play: async ({ canvasElement }) => {
      const c = within(canvasElement)
      await waitFor(() => expect(c.getByRole('textbox', { name: 'Email address' })).toHaveAttribute('readonly'))
      const session = Promise.withResolvers<AuthResult>()
      tab.session.mockReturnValue(session.promise)
      document.dispatchEvent(new Event('visibilitychange'))
      if (listFirst) {
        inbox.resolve(result)
        await settled()
        await expect(c.queryByRole('heading', { name: 'Join Studio' })).toBeNull()
      }
      const another = reached({ account: { id: 'acct_2', email: 'jo@example.test' }, workspace: null })
      session.resolve(listFirst ? { ok: false, status: 401, code: 'unauthenticated' } : another)
      await expect(await c.findByText(COPY.sessionExpired)).toBeVisible()
      tab.session.mockResolvedValue(another)
      document.dispatchEvent(new Event('visibilitychange'))
      const field = await c.findByRole('textbox', { name: 'Workspace name' })
      await userEvent.type(field, 'New workspace')
      if (!listFirst) inbox.resolve(result)
      await settled()
      await expect(c.getByRole('textbox', { name: 'Workspace name' })).toHaveValue('New workspace')
      await expect(c.getByText('jo@example.test')).toBeVisible()
      await expect(c.queryByRole('heading', { name: 'Join Studio' })).toBeNull()
    },
  }
}

export const LogInPendingInviteChanged = pendingInvitations('Account changes while invitations load', openInvitations)
export const LogInPendingInviteExpired = pendingInvitations('The previous account’s invitation request expires', 'expired')
export const LogInPendingInviteOffline = pendingInvitations('The previous account’s invitation request fails', null)
export const LogInPendingInviteSignedOut = pendingInvitations('Invitations arrive while checking a sign-out', openInvitations, true)

function staleInbox(joined: boolean): Story {
  const tab = otherTab()
  const account = { id: 'acct_1', email: 'linh@tranadvisory.example' }
  const list = fn<Invites['list']>()
  let pending: PromiseWithResolvers<typeof openInvitations>
  return {
    name: joined ? 'Joining elsewhere while invitations load' : 'Withdrawal while invitations load',
    beforeEach: () => {
      pending = Promise.withResolvers()
      list.mockReset().mockReturnValueOnce(pending.promise).mockResolvedValue({ name: null, invitations: [] })
      tab.session.mockReset().mockResolvedValue(reached({ account, workspace: null }))
      tab.leave.mockClear()
    },
    render: () => <Login env={{ ...tab.env, auth: { ...tab.env.auth, invitations: () => ({ list, answer: reply }) } }} />,
    play: async ({ canvasElement }) => {
      const c = within(canvasElement)
      await waitFor(() => expect(list).toHaveBeenCalledTimes(1))
      if (joined) tab.session.mockResolvedValue(reached({ account, workspace: { slug: 'kestrel-co' } }))
      comeBack()
      if (joined) await waitFor(() => expect(tab.leave).toHaveBeenCalledWith('/kestrel-co/inbox'))
      else await c.findByRole('textbox', { name: 'Workspace name' })
      pending.resolve(openInvitations)
      await settled()
      await expect(c.queryByRole('heading', { name: 'Join Studio' })).toBeNull()
      if (!joined) await expect(c.getByRole('textbox', { name: 'Workspace name' })).toHaveFocus()
    },
  }
}

export const LogInPendingJoined = staleInbox(true)
export const LogInPendingWithdrawn = staleInbox(false)

function retryPendingInvitations(sameAccount: boolean): Story {
  const tab = otherTab()
  const original = reached({ account: { id: 'acct_1', email: 'linh@tranadvisory.example' }, workspace: null })
  let inbox: PromiseWithResolvers<typeof openInvitations>
  return {
    name: sameAccount ? 'Retry after the session check goes offline' : 'Another account signs in while the session check is unavailable',
    beforeEach: () => {
      inbox = Promise.withResolvers()
      tab.session.mockReset().mockResolvedValue(original)
    },
    render: () => <Login env={{ ...tab.env, auth: {
      ...tab.env.auth,
      invitations: () => ({ list: () => inbox.promise, answer: reply }),
    } }} />,
    play: async ({ canvasElement }) => {
      const c = within(canvasElement)
      await waitFor(() => expect(c.getByRole('textbox', { name: 'Email address' })).toHaveAttribute('readonly'))
      const session = Promise.withResolvers<AuthResult>()
      tab.session.mockReturnValue(session.promise)
      document.dispatchEvent(new Event('visibilitychange'))
      if (sameAccount) {
        inbox.resolve(openInvitations)
        await settled()
        session.reject(new TypeError('Offline'))
      } else session.resolve({ ok: false, status: 503, code: 'unavailable' })
      const retry = await c.findByRole('button', { name: 'Try again' })
      if (!sameAccount) inbox.resolve(openInvitations)
      await settled()
      await expect(c.queryByRole('heading', { name: 'Join Studio' })).toBeNull()
      await expect(c.queryByText('linh@tranadvisory.example')).toBeNull()
      tab.session.mockResolvedValue(sameAccount ? original : reached({ account: { id: 'acct_2' }, workspace: null }))
      await userEvent.click(retry)
      await expect(sameAccount ? await c.findByRole('heading', { name: 'Join Studio' }) : await c.findByText(COPY.sessionExpired)).toBeVisible()
      if (!sameAccount) await expect(c.queryByRole('heading', { name: 'Join Studio' })).toBeNull()
    },
  }
}

export const LogInPendingInviteRetry = retryPendingInvitations(true)
export const LogInPendingInviteRetryChanged = retryPendingInvitations(false)

export const LongInvitations: Story = {
  ...offered('Invitations with long names', {
    invitations: [
      { ...studio, workspace: 'Công ty trách nhiệm hữu hạn tư vấn miền Trung và Tây Nguyên', inviter: 'Đặng Thị Ngọc Hân Nguyễn Hoàng Phương Thảo', factory: true },
      { ...library, workspace: 'Q' },
    ],
    name: null,
  }),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const first = await c.findByRole('button', { name: /Công ty/ })
    await expect(first).toHaveAccessibleName(/Đặng Thị Ngọc Hân Nguyễn Hoàng Phương Thảo invited you as a Member with Factory./)
    await expect(c.getByRole('button', { name: /^Q / })).toBeVisible()
  },
}
