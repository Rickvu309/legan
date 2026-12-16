export type MailMessage = { to: string; subject: string; text: string; html?: string; replyTo?: string }
export type Mail = { send(message: MailMessage): Promise<void> }

export type MemoryMail = Mail & { sent: MailMessage[] }

export function memoryMail(): MemoryMail {
  const sent: MailMessage[] = []
  return {
    sent,
    send: async message => {
      sent.push(message)
    },
  }
}

export const unconfiguredMail: Mail = {
  send: async () => {
    throw new Error('Mail is not configured.')
  },
}
