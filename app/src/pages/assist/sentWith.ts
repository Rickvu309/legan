type KnownFile = { fileId?: string; id?: string; name?: string; text?: string }
type FilesHolder = { files?: readonly KnownFile[] }
type SentInput = { fileId: string; path: string; text?: string; document?: string | null }
type SentRecord = { document?: string | null; sources?: readonly string[]; inputs?: readonly SentInput[] }
type SentSession = { runs: readonly { id: string }[]; sources?: readonly string[] }

const UNREAD = new Set<string | null>(['failed', 'unsupported', 'waiting', 'unread'])

let last: { projects: readonly FilesHolder[]; issues: readonly FilesHolder[]; known: Map<string, KnownFile> } | null = null

export function knownFiles(projects: readonly FilesHolder[] = [], issues: readonly FilesHolder[] = []): Map<string, KnownFile> {
  if (last?.projects === projects && last.issues === issues) return last.known
  const known = new Map<string, KnownFile>()
  for (const file of [...projects.flatMap(p => p.files ?? []), ...issues.flatMap(i => i.files ?? [])]) {
    const id = file?.fileId ?? file?.id
    if (id && !known.has(id)) known.set(id, file)
  }
  last = { projects, issues, known }
  return known
}

const isCopy = (input: SentInput, inputs: readonly SentInput[]) => input.path.endsWith('.txt') && inputs.some(other => other.path + '.txt' === input.path)
const isAttached = (input: SentInput) => input.path.startsWith('inputs/')

export function sentFiles(inputs: readonly SentInput[] = [], known: Map<string, KnownFile> = new Map(), queued = false) {
  return inputs.filter(input => isAttached(input) && !isCopy(input, inputs)).map(input => {
    const file = known.get(input.fileId)
    const read = input.text ?? file?.text ?? null
    return { fileId: input.fileId, name: file?.name || input.path.split('/').at(-1), unread: UNREAD.has(read) && !(queued && read === 'waiting') ? read : null, image: read === 'none' }
  })
}

export const sentSources = (record: SentRecord | null | undefined, session: SentSession, run: { id: string }): readonly string[] => record?.sources ?? (session.runs[0]?.id === run.id ? session.sources ?? [] : [])

const isWorkingCopy = (input: SentInput) => !input.path.includes('/')
const isReference = (input: SentInput) => input.path.startsWith('reference/')

function handedDocuments(record: SentRecord | null | undefined) {
  if (!record?.inputs) return [record?.document]
  const copies = record.inputs.filter(isWorkingCopy)
  const older = copies.some(input => !input.document) ? [record.document] : []
  return [...copies.map(input => input.document), ...older, ...record.inputs.filter(isReference).map(input => input.document)]
}

export const sentDocuments = (record: SentRecord | null | undefined, session: SentSession, run: { id: string }): string[] => [...new Set([...handedDocuments(record), ...sentSources(record, session, run)].filter((id): id is string => Boolean(id)))]
