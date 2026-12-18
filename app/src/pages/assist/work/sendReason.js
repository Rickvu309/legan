const count = n => n === 1 ? '1 file' : `${n} files`
const lower = text => text.charAt(0).toLowerCase() + text.slice(1)

export function sendReason({ busy = false, waiting = null, issue = null, remote = false, chosen = null, computers = [], files = [] }) {
  if (busy) {
    const text = waiting ? `${issue.id} is ${lower(waiting.label)}. Open it to see what it needs.` : `Legan is working on ${issue.id}. Open it to follow along.`
    return { text, blocked: false }
  }
  if (!remote) return null
  if (!chosen) return { text: 'Legan needs a computer to work.', action: 'add', blocked: true }
  if (chosen.status !== 'online') {
    const other = computers.some(c => c.id !== chosen.id && c.status === 'online')
    return { text: `“${chosen.name}” is offline.`, action: other ? 'choose' : 'add', blocked: true }
  }
  const failed = files.filter(f => f.state === 'failed').length
  if (failed) return { text: `${count(failed)} couldn’t upload. Remove ${failed === 1 ? 'it' : 'them'} to send.`, blocked: true }
  const uploading = files.filter(f => f.state === 'uploading').length
  if (uploading) return { text: `Uploading ${count(uploading)}…`, blocked: true }
  return null
}

export const REASON_ACTIONS = { add: 'Add computer', choose: 'Choose another' }
