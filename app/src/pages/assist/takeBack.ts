import type { WaitingText } from '../../../../shared/index.ts'
import { toast } from '../../design-system/index.ts'
import { ApiError } from '../../lib/remote/index.ts'
import { getState } from '../../lib/store.ts'
import { beginEdit, forgetEdit, leaveEdit } from './lateEdit.ts'
import { letGo } from './letGo.ts'
import { hostedRuns, readWaiting } from './sessions.ts'
import { setTaken, type Shown } from './waitingLine.ts'

export const FAILED = 'Legan can’t be reached. Check your connection and try again.'
const STARTED = 'Legan has already started this message.'
const STAYS = 'Legan’s agent already has this message, so it can’t be taken back.'
const READ = 'Legan has already read this message.'
const NOT_YET = 'Legan couldn’t take this message back yet.'

export type Back = WaitingText & { insteadOf: string[] }

export async function takeBack(session: string, { id, requestId, state }: Shown, isEdit = false): Promise<Back | null> {
  const before = getState().waitingTexts?.[requestId]?.insteadOf ?? []
  let refused = false
  const askBack = async () => await hostedRuns()?.waiting?.remove(id).catch(error => {
    refused = error instanceof ApiError && error.code === 'already_given'
    return null
  }) ?? null
  if (isEdit) beginEdit(requestId, { session, id, insteadOf: before })
  else forgetEdit(requestId)
  setTaken(requestId, state !== 'handed')
  let back = await askBack()
  let isOpen = false
  if (back?.state === 'handed') {
    setTaken(requestId, false)
    const { item, stuck } = await letGo(session, requestId)
    const isUnclear = item?.state === 'unclear'
    if (!stuck && !isUnclear) back = await askBack()
    isOpen = !!stuck || isUnclear || back?.state === 'handed'
    if (isOpen && !isUnclear && stuck !== 'lost') toast(NOT_YET)
  }
  if (refused || (back && !isOpen)) forgetEdit(requestId)
  if (isEdit) leaveEdit(requestId, readWaiting)
  if (isOpen) return null
  if (back?.state === 'removed') return { ...back, insteadOf: [...before, requestId] }
  setTaken(requestId, false)
  const late = refused ? STAYS : back?.state === 'read' ? READ : back?.run ? STARTED : null
  toast(late ?? FAILED, late ? {} : { tone: 'error', replaceKey: 'waiting-failed' })
  return null
}
