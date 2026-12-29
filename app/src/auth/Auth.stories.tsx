import { useState } from 'react'
import type { MouseEvent } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import type { AuthResult, SignInEnv, Step, StepProps } from './live.ts'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { AuthFlow } from './AuthFlow.tsx'
import { Auth, resetAuth } from './Auth.tsx'
import { Login } from './Login.tsx'
import { Button } from '../design-system/index.ts'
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
const defaults: Record<Step, Partial<StepProps[Step]>> = { email: {}, code: { email: 'linh@tranadvisory.example' }, workspace: { address: 'tran-advisory' }, link: {}, again: {}, 'still-in': { href: '/logout' } }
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
