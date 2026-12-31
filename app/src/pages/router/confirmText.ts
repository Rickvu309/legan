import type { ApiError } from '../../lib/remote/index.ts'
import { waitText } from '../../lib/mailCode/index.ts'
import { failedText } from './hubCalls.ts'

export function sentSays({ sent, wait }: { sent: boolean; wait: number }, first: boolean): string | null {
  if (sent) return first ? null : 'New code sent. Use the latest email.'
  return first ? 'The last code you asked for in this browser still works. Use that one.' : `The last code you asked for in this browser still works. Wait ${waitText(wait)} for a new one.`
}

export const sendFailed = (error: unknown): string =>
  (error as Partial<ApiError>).code === 'mail_failed' ? 'Legan couldn’t send the email. Try again in a minute.' : failedText(error, 'Legan couldn’t send the email. Try again.')

export function codeFailed(error: unknown): { says: string; again: boolean } {
  const { code } = error as Partial<ApiError>
  if (code === 'auth_code_invalid') return { says: 'The code is wrong or has expired. Check it, or resend the code.', again: false }
  if (code === 'auth_too_many_tries') return { says: 'Too many wrong codes. Resend the code to get a new one.', again: false }
  return { says: failedText(error, 'Legan couldn’t check the code. Try again.'), again: true }
}
