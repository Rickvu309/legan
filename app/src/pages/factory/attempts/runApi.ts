import { ApiError, api, remote } from '../../../lib/remote/index.ts'
import { standIn } from '../api.ts'
import { stopPress } from '../review/standIn.ts'
import { stopTry } from '../target/standIn.ts'
import { answerRun, stopRun } from './standIn.ts'

async function reached(change: () => void): Promise<void> {
  if (standIn.waitMs) await new Promise(resolve => setTimeout(resolve, standIn.waitMs))
  if (!standIn.reachable) throw new ApiError({ code: 'network', status: 0 })
  change()
}

export async function stopBuild(run: string): Promise<void> {
  if (remote()) await api().runs.stop(run)
  else await reached(() => { if (!stopTry(run) && !stopPress(run)) stopRun(run) })
}

export async function answerBuild(run: string, { requestId, text }: { requestId: string; text: string }): Promise<void> {
  if (remote()) await api().runs.answer(run, { requestId, text })
  else await reached(() => answerRun(run, text))
}
