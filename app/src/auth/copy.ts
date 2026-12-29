import { NAME_LONG, SLUG_SHAPE } from '../lib/workspaceRules/index.ts'

export type Refusal = { code: string; retryAfter?: number }

export const UNREACHABLE = 'Legan can’t be reached right now. Check your connection, then try again.'

export const COPY = {
  emailTitle: 'Log in to Legan',
  signupTitle: 'Create your account',
  emailLead: (product: string) => `You’ll continue to ${product}.`,
  aboutLink: 'Learn more',
  mayBeLeft: 'Some unsent work may still be in this browser.',
  codeHelp: 'Check your spam folder or resend the code. Only the latest email works, for 10 minutes.',
  remembers: 'This browser remembers how you last signed in.',
  slugHint: '3 to 32 lowercase letters, numbers or hyphens.',
  emailMissing: 'Enter your email address.',
  emailInvalid: 'Enter a valid email address.',
  codeShort: 'Enter the 6-digit code from the email.',
  resent: 'New code sent. Use the latest email.',
  nameMissing: 'Enter a name for your workspace.',
  nameLong: NAME_LONG,
  slugShape: SLUG_SHAPE,
  slugOther: 'Choose another address.',
  sessionExpired: 'Your sign-in expired. Enter your email to get a new code.',
  againTitle: 'Not logged in yet',
  againLead: 'Logging in to this part of Legan didn’t work.',
  stillInPage: 'Log out',
  stillInTitle: 'You’re still logged in',
  stillInLead: 'Logging out didn’t work.',
  linkChecking: 'Checking your link…',
  linkFailed: 'Couldn’t check your link',
  linkQuestion: 'Log in as',
  linkLead: 'Only log in if this is your address.',
  linkUsed: 'That sign-in link is used or has expired. Enter your email to get a new one.',
}

const count = (n: number, unit: string): string => (n === 1 ? `1 ${unit}` : `${n} ${unit}s`)
const minutes = (seconds: number): number => (seconds < 60 ? 0 : Math.ceil(seconds / 60))
const waitText = (seconds: number): string => (minutes(seconds) ? count(minutes(seconds), 'minute') : count(seconds, 'second'))

export function startMessage(result: Refusal): string {
  if (result.code === 'auth_rate_limited') return `Wait ${waitText(result.retryAfter || 60)}, then try again.`
  if (result.code === 'mail_failed') return 'We couldn’t send the email. Try again in a minute.'
  if (result.code === 'invalid_request') return COPY.emailInvalid
  return UNREACHABLE
}

export function verifyMessage(result: Refusal): string {
  if (result.code === 'auth_code_invalid') return 'The code is wrong or has expired. Check it, or resend the code.'
  if (result.code === 'auth_too_many_tries') return 'Too many wrong codes. Open the link in the email, or resend the code.'
  if (result.code === 'invalid_request') return COPY.codeShort
  return UNREACHABLE
}

export const resendLabel = (wait: number): string => (wait > 0 ? `Resend code in ${minutes(wait) ? `${minutes(wait)} min` : `${wait}s`}` : 'Resend code')

export const codeDigits = (value: unknown): string => String(value).replace(/\D/g, '').slice(0, 6)

export const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function emailProblem(value: string): string {
  if (!value) return COPY.emailMissing
  return EMAIL_SHAPE.test(value) ? '' : COPY.emailInvalid
}

export const cleanSlug = (value: string): string => value.toLowerCase().replace(/\s+/g, '-')

export function codeFailure(result: Refusal & { status: number }) {
  return { codeError: verifyMessage(result), retryCode: result.status >= 500 || (result.status === 0 && result.code === 'network') }
}
