import { getState, update, uid } from './store.ts'

export function logAudit(actor: string, event: string, issue: string | null = null): void {
  if (getState().workspace?.isShared) return
  const time = new Date().toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
  update(s => ({ auditLog: [{ id: uid('au'), date: 'Jan 15', time, actor, event, issue }, ...(s.auditLog || [])] }))
}
