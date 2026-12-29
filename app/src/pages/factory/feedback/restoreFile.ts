import type { IssueFile } from '../../../../../shared/index.ts'
import { removals } from '../../../lib/restore/index.ts'

export const rememberFile = removals<IssueFile>(item => item.fileId)
