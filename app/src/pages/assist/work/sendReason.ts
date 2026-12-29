import { computerSaid } from '../computerWords.ts'

export const asksAgent = (reason: string | undefined): boolean => reason === 'agent_not_chosen'

type SendComputer = { id: string; name: string; status: string }
type SendWork = {
  busy?: boolean
  waiting?: { label: string } | null
  issue?: { id: string } | null
  remote?: boolean
  code?: boolean
  chosen?: SendComputer | null
  computers?: readonly SendComputer[]
  files?: readonly { state: string }[]
  will?: { waiting: { text: string } | null; refused: { reason?: string; text: string } | null }
}
type SendReason = { text: string; action?: 'add' | 'choose' | 'agent' | 'computers'; blocked: boolean }

const count = (n: number) => n === 1 ? '1 file' : `${n} files`
export const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1)

export function failedFiles(files: readonly { state: string }[]): string | null {
  const failed = files.filter(f => f.state === 'failed').length
  return failed ? `${count(failed)} couldn’t upload. Remove ${failed === 1 ? 'it' : 'them'} to send.` : null
}

export function sendReason({ busy = false, waiting = null, issue = null, remote = false, code = false, chosen = null, computers = [], files = [], will }: SendWork): SendReason | null {
  if (busy) {
    const text = waiting ? `${issue!.id} is ${lower(waiting.label)}. Open it to see what it needs.` : `Legan is working on ${issue!.id}. Open it to follow along.`
    return { text, blocked: false }
  }
  if (!remote && !code) return null
  if (!chosen) return { text: 'Add a computer so Legan can start.', action: 'add', blocked: true }
  if (chosen.status !== 'online') {
    const other = computers.some(c => c.id !== chosen.id && c.status === 'online')
    const said = computerSaid(chosen, computers)
    return { text: other ? `“${said}” is offline. Choose another computer.` : `${computers.length > 1 ? `“${said}”` : said} is offline. Wake it, or start Legan on it again.`, action: other ? 'choose' : 'computers', blocked: true }
  }
  if (!remote) return null
  const text = failedFiles(files)
  if (text) return { text, blocked: true }
  const uploading = files.filter(f => f.state === 'uploading').length
  if (uploading) return { text: `Uploading ${count(uploading)}…`, blocked: true }
  if (will?.refused) return { text: will.refused.text, action: asksAgent(will.refused.reason) ? 'agent' : 'choose', blocked: true }
  return will?.waiting ? { text: will.waiting.text, blocked: false } : null
}
