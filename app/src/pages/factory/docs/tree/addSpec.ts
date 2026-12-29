import type { Blueprint, Requirement } from '../../../../../../shared/index.ts'
import { toast } from '../../../../design-system/index.ts'
import { ApiError, newRequestId } from '../../../../lib/remote/index.ts'
import { getRoute, navigate } from '../../../../lib/router.ts'
import { getState } from '../../../../lib/store.ts'
import { arrived, factoryApi } from '../../api.ts'
import { KINDS, recordPath } from '../../kit/kinds.ts'
import { unanswered } from '../../kit/refusal.ts'
import type { DocKind } from '../../kit/spec.ts'
import { endOrder } from './place.ts'
import { COLLECTION, placed } from './sections.ts'

export type AddSpec = { kind: DocKind; project: string; section: string; parent?: string | null }

type Input = { requestId: string; project: string; title: string; section: string; parent: string | null; order?: number }

const DOUBLE_PRESS_MS = 400

const working = new Set<string>()
const refused = new Map<string, Input>()

const send = (kind: DocKind, input: Input): Promise<Requirement | Blueprint> => kind === 'requirement' ? factoryApi().createRequirement(input) : factoryApi().createBlueprint(input)

function inputFor({ kind, project, section, parent = null }: AddSpec): Input {
  const all: readonly (Requirement | Blueprint)[] = getState()[COLLECTION[kind]] ?? []
  const order = endOrder(placed(kind, all.filter(one => one.project === project)), section, parent)
  return { requestId: newRequestId(kind), project, title: `Untitled ${KINDS[kind].name.toLowerCase()}`, section, parent, ...(order !== undefined && { order }) }
}

export async function addSpec(place: AddSpec): Promise<void> {
  const { kind, project, section, parent = null } = place
  const list = `${project}:${kind}`
  if (working.has(list)) return
  working.add(list)
  const spot = `${list}:${section}:${parent ?? ''}`
  const input = refused.get(spot) ?? inputFor(place)
  const { raw } = getRoute()
  try {
    const { id, key } = await send(kind, input)
    refused.delete(spot)
    await arrived(COLLECTION[kind], id)
    const open = () => navigate(`${recordPath(kind, key)}?new=1`)
    if (getRoute().raw === raw) open()
    else toast(`${key} created`, { action: 'View', onAction: open })
    await new Promise(resolve => setTimeout(resolve, DOUBLE_PRESS_MS))
  } catch (error) {
    refused.set(spot, input)
    const refusal = error instanceof ApiError && !error.network && error.status < 500 ? error.message : null
    toast(refusal === null ? `${unanswered(error)}, so it may not have been created` : `Nothing was created. ${refusal}`, { tone: 'error', action: 'Try again', onAction: () => void addSpec(place), replaceKey: `add:${list}` })
  } finally {
    working.delete(list)
  }
}
