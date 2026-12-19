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
  blank: [
    { icon: 'draftDoc', label: 'Draft it from the title', prompt: 'Write a first draft of this document from its title.' },
    { icon: 'details', label: 'Outline the sections', prompt: 'Outline the sections this document should have, as headings with one line each.' },
  ],
  deck: [
    { icon: 'deck', label: 'Make every title an action title', prompt: 'Rewrite every slide title in this deck as an action title.' },
    { icon: 'docLink', label: 'Add missing source footnotes', prompt: 'Add a source footnote to every slide in this deck that has none.' },
    { icon: 'collapse', label: 'One message per slide', prompt: 'Tighten this deck so each slide makes one point.' },
  ],
  template: [
    { icon: 'draftDoc', label: 'Draft the body from the fields', prompt: 'Draft the body of this document from its fields.' },
    { icon: 'checkCircle', label: 'Check it against the guidelines', prompt: 'Check this document against its template’s guidelines and list what to fix.' },
    { icon: 'edit', label: 'Make it more formal', prompt: 'Make this document more formal.' },
  ],
  project: [
    { icon: 'insights', label: 'Where does this project stand?', prompt: 'Summarize where this project stands.' },
    { icon: 'draftDoc', label: 'Draft an update to post', prompt: 'Draft a short update on this project as a document, for me to post.' },
    { icon: 'alertCircle', label: 'List the open risks', prompt: 'List the open risks in this project.' },
  ],
}

export function contextKind({ issue, document, documentKind = 'document', project }) {
  if (document) return documentKind
  if (issue) return 'issue'
  if (project) return 'project'
  return null
}

const TEXT_BLOCKS = new Set(['p', 'h1', 'h2', 'h3', 'li', 'ol', 'quote', 'check'])

export const blankDocument = doc => Array.isArray(doc?.body) && doc.body.every(b => TEXT_BLOCKS.has(b?.type ?? 'p') && !String(b?.text ?? '').trim())

export const suggestionsFor = context => SUGGESTIONS[contextKind(context)] ?? []

export function panelWork({ prompt, issue = null, document = null, project = null, sources = [], files = [], agent, model = null }) {
  return {
    prompt,
    ...(agent && { agent, model: model ?? null }),
    issue: issue ?? null,
    project: project ?? null,
    document: document ?? null,
    sources: [...new Set(sources.filter(id => id && id !== document && id !== issue))],
    files: (files ?? []).filter(f => f?.fileId),
  }
}

const lastAt = session => session.activities?.at(-1)?.at ?? session.createdAt ?? ''

export function documentSession(sessions, documentId) {
  if (!documentId) return null
  const about = sessions.filter(s => !s.archivedAt && (s.document === documentId || s.documents?.includes(documentId)))
  return about.sort((a, b) => lastAt(b).localeCompare(lastAt(a)))[0] ?? null
}
