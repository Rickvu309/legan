import type { Module } from '../../platform/index.ts'
import { bot } from '../bot/index.ts'
import { decks } from '../decks/index.ts'
import { documents } from '../documents/index.ts'
import { factory } from '../factory/index.ts'
import { files } from '../files/index.ts'
import { grants } from '../grants/index.ts'
import { identity } from '../identity/index.ts'
import { machines } from '../machines/index.ts'
import { needs } from '../needs/index.ts'
import { runs } from '../runs/index.ts'
import { workspace } from '../workspace/index.ts'
import { actingFor } from './building.ts'
import { createCalls } from './call.ts'
import { door } from './door.ts'
import { factoryKinds } from './kinds/factory.ts'
import { officeKinds } from './kinds/office.ts'
import { runKinds } from './kinds/runs.ts'
import { waitingKinds } from './kinds/waiting.ts'
import { createActionLog, eraseActions } from './log.ts'
import { pages } from './pages.ts'
import { createServed, eraseServed } from './served.ts'
import { agentTools } from './tools/index.ts'
import type { Parts, ToolParts } from './types.ts'
import { issueTargets } from './work/issue.ts'
import { orderTargets } from './work/order.ts'

const SWEEP_EVERY_MS = 60 * 60_000

export const mcp: Module = {
  name: 'mcp',
  migrations: new URL('./migrations/', import.meta.url),
  start(platform, use) {
    const log = createActionLog(platform)
    const connections = use(grants)
    const served = createServed(platform, connections)
    platform.every(SWEEP_EVERY_MS, () => log.sweep())
    platform.every(SWEEP_EVERY_MS, () => served.sweep())
    const parts: Parts = {
      platform,
      identity: use(identity),
      grants: connections,
      records: use(workspace),
      files: use(files),
      machines: use(machines),
      runs: use(runs),
      decks: use(decks),
      documents: use(documents),
      factory: use(factory),
      needs: use(needs),
      bot: use(bot),
      log,
      served,
    }
    const { mode, accounts } = platform.config.mcp
    if (mode !== 'off') parts.runs.search.openFor(mode === 'on' ? 'all' : accounts)
    parts.factory.builds.connections(actingFor(parts))
    const toolParts: ToolParts = {
      ...parts,
      kinds: [officeKinds, factoryKinds, runKinds, waitingKinds].flatMap(kinds => kinds(parts)),
      targets: [issueTargets, orderTargets].flatMap(targets => targets(parts)),
    }
    const laneParts = { ...toolParts, calls: createCalls(parts, agentTools(toolParts)) }
    return {
      routes: app => pages(app, laneParts),
      direct: app => door(app, laneParts),
      erase: { personal: { ...eraseActions.personal, ...eraseServed.personal } },
    }
  },
}
