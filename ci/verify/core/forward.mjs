import { readFileSync } from 'node:fs'

export function readForward(file) {
  const [head, ...body] = readFileSync(file, 'utf8').split('\n')
  const subject = /^Subject: (.+)$/.exec(head)?.[1]
  if (!subject || !body.join('').trim()) throw new Error(`${file} is no mail to forward: its first line is "Subject: …" and the text of the mail comes after it`)
  return { subject, text: body.join('\n') }
}
