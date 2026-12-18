const SUGGESTIONS = {
  issue: [
    { icon: 'details', label: 'Summarize this issue', prompt: 'Summarize this issue in a few lines.' },
    { icon: 'draftDoc', label: 'Draft a plan as a document', prompt: 'Write a step-by-step plan for this issue as a document.' },
    { icon: 'help', label: 'What’s missing to start?', prompt: 'What is missing before work on this issue can start?' },
  ],
  document: [
    { icon: 'collapse', label: 'Make it shorter', prompt: 'Make this document shorter and keep the key points.' },
    { icon: 'checkCircle', label: 'Check it for mistakes', prompt: 'Check this document for mistakes and list what to fix.' },
    { icon: 'detailsTop', label: 'Add a summary at the top', prompt: 'Add a short summary at the top of this document.' },
  ],
  project: [
    { icon: 'insights', label: 'Where does this project stand?', prompt: 'Summarize where this project stands.' },
    { icon: 'draftDoc', label: 'Draft an update to post', prompt: 'Draft a short update on this project as a document, for me to post.' },
    { icon: 'alertCircle', label: 'List the open risks', prompt: 'List the open risks in this project.' },
  ],
}

export function contextKind({ issue, document, project }) {
  if (document) return 'document'
  if (issue) return 'issue'
  if (project) return 'project'
  return null
}

export const suggestionsFor = context => SUGGESTIONS[contextKind(context)] ?? []

export function panelWork({ prompt, issue = null, document = null, project = null, sources = [], files = [] }) {
  return {
    prompt,
    issue: issue ?? null,
    project: project ?? null,
    document: document ?? null,
    sources: [...new Set(sources.filter(id => id && id !== document && id !== issue))],
    files: (files ?? []).filter(f => f?.fileId),
  }
}
