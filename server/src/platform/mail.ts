export type MailMessage = { to: string; subject: string; text: string; html?: string; replyTo?: string }
export type Mail = { send(message: MailMessage): Promise<void> }

export type MemoryMail = Mail & { sent: MailMessage[] }

// Keeps every message in memory, for tests.
export function memoryMail(): MemoryMail {
  const sent: MailMessage[] = []
  return {
    sent,
    send: async message => {
      sent.push(message)
    },
  }
}

// The deployed adapter (Resend) arrives with the identity module. Until then sending fails loudly instead of dropping mail.
export const unconfiguredMail: Mail = {
  send: async () => {
    throw new Error('Mail is not configured.')
  },
}
