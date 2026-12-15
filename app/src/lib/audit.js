import { update, uid } from './store.js'

export function logAudit(actor, event, issue = null) {
  const time = new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
  update(s => ({ auditLog: [{ id: uid('au'), date: 'Jan 15', time, actor, event, issue }, ...(s.auditLog || [])] }))
}
