export const sentFileIds = files => (files ?? []).filter(f => f?.fileId).map(f => ({ fileId: f.fileId }))

export function followUpInput({ session, run, requestId, documentId, message, machineId, sources = [], files = [] }) {
  const ids = [...new Set((sources ?? []).filter(id => id && id !== documentId))]
  const sent = sentFileIds(files)
  return {
    requestId, sessionId: session.id, issueId: session.issue ?? null, documentId,
    projectId: session.project ?? null, message, agent: run?.agent ?? session.agent ?? 'claude', model: session.model ?? run?.model ?? null, machineId,
    ...(ids.length > 0 && { sources: ids }),
    ...(sent.length > 0 && { files: sent }),
  }
}
