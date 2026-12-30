import { status } from '../status.ts'
import type { Tools } from '../types.ts'
import { decideTools } from './decide.ts'
import { documentsTools } from './documents.ts'
import { findTools } from './find.ts'
import { issuesTools } from './issues.ts'
import { planTools } from './plan.ts'
import { projectsTools } from './projects.ts'
import { removeTools } from './remove.ts'
import { suggestTools } from './suggest.ts'
import { undoTools } from './undo.ts'
import { waitTools } from './wait.ts'
import { workTools } from './work.ts'

const groups = [status, findTools, waitTools, issuesTools, projectsTools, documentsTools, workTools, suggestTools, planTools, decideTools, removeTools, undoTools]

export const agentTools: Tools = parts => [...groups.flatMap(group => group(parts)), ...parts.targets.flatMap(target => target.tools)]
