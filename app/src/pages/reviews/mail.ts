import type { ReviewEmail } from '../../../../shared/index.ts'

export const sender = (email: Pick<ReviewEmail, 'from' | 'fromAddress'>) => email.fromAddress
export const mailAddress = (address?: string) => `<${address}>`
