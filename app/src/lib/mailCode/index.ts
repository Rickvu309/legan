const count = (n: number, unit: string): string => (n === 1 ? `1 ${unit}` : `${n} ${unit}s`)
const minutes = (seconds: number): number => (seconds < 60 ? 0 : Math.ceil(seconds / 60))

export const waitText = (seconds: number): string => (minutes(seconds) ? count(minutes(seconds), 'minute') : count(seconds, 'second'))

export const resendLabel = (wait: number): string => (wait > 0 ? `Resend code in ${minutes(wait) ? `${minutes(wait)} min` : `${wait}s`}` : 'Resend code')

export const codeDigits = (value: unknown): string => String(value).replace(/\D/g, '').slice(0, 6)

export const CODE_SHORT = 'Enter the 6-digit code from the email.'
