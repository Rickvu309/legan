import type { IssueFile } from '../../../../../shared/index.ts'
import { restoreOne } from '../../../lib/restore/index.ts'

export function restoreFile(before: IssueFile[], removed: IssueFile, current: IssueFile[]) {
  return restoreOne(before, removed, current, file => file.fileId)
}
