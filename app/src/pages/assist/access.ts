import { canAgentRead } from '../../lib/issueFields.ts'
import { canAssign, documentRole } from '../workspace/documents/documentState.ts'
import type { Issue } from '../../../../shared/index.ts'

export { agentDocument, canAssign, linkedDocument, writtenAt } from '../workspace/documents/documentState.ts'

type AssignState = Parameters<typeof canAssign>[0]

export const agentIssue = (s: AssignState, issue: Pick<Issue, 'team' | 'importedPrivate' | 'project'>): boolean => canAssign(s, issue.team) && canAgentRead(issue)

type Readable = Parameters<typeof documentRole>[0]

export const readableDocuments = <D extends Readable>(documents: readonly D[], reader: Parameters<typeof documentRole>[1]): D[] => documents.filter(doc => documentRole(doc, reader))
