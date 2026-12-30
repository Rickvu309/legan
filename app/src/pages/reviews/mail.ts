import type { ReviewEmail } from '../../../../shared/index.ts'

export const sender = (email: Pick<ReviewEmail, 'from' | 'fromAddress'>) => email.fromAddress || email.from
export const mailAddress = (address?: string) => address ? `<${address}>` : ''
