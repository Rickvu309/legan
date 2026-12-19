const UNREAD = new Set(['failed', 'unsupported'])

let last = null

export function knownFiles(projects = [], issues = []) {
  if (last?.projects === projects && last.issues === issues) return last.known
  const known = new Map()
  for (const file of [...projects.flatMap(p => p.files ?? []), ...issues.flatMap(i => i.files ?? [])]) {
    const id = file?.fileId ?? file?.id
    if (id && !known.has(id)) known.set(id, file)
  }
  last = { projects, issues, known }
  return known
}

const isCopy = (input, inputs) => input.path.endsWith('.txt') && inputs.some(other => other.path + '.txt' === input.path)
const isAttached = input => input.path.startsWith('inputs/')

export function sentFiles(inputs = [], known = new Map()) {
  return inputs.filter(input => isAttached(input) && !isCopy(input, inputs)).map(input => {
    const file = known.get(input.fileId)
    const read = input.text ?? file?.text ?? null
    return { fileId: input.fileId, name: file?.name || input.path.split('/').at(-1), unread: UNREAD.has(read) ? read : null, image: read === 'none' }
  })
}

export const sentSources = (record, session, run) => record?.sources ?? (session.runs[0]?.id === run.id ? session.sources ?? [] : [])

const isWorkingCopy = input => !input.path.includes('/')
const isReference = input => input.path.startsWith('reference/')

function handedDocuments(record) {
  if (!record?.inputs) return [record?.document]
  const copies = record.inputs.filter(isWorkingCopy)
  const older = copies.some(input => !input.document) ? [record.document] : []
  return [...copies.map(input => input.document), ...older, ...record.inputs.filter(isReference).map(input => input.document)]
}

export const sentDocuments = (record, session, run) => [...new Set([...handedDocuments(record), ...sentSources(record, session, run)].filter(Boolean))]
