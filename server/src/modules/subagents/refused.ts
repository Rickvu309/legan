import type { AgentId } from '../../../../shared/index.ts'
import { ToolRefused } from '../../platform/index.ts'
import type { Refusal } from './workText.ts'

export type OtherAi = { agent: AgentId; name: string; source: string; label: string }
export type RefusedStart = { ok: false; reason: string; text: string; until?: string; choices?: OtherAi[] }

export class NotStarted extends Error {
  readonly answer: RefusedStart
  constructor(answer: RefusedStart) {
    super(answer.text)
    this.answer = answer
  }
}

export const refused = (reason: string, text: string): NotStarted => new NotStarted({ ok: false, reason, text })

export class NotNow extends ToolRefused {}

export class RefusedFor extends ToolRefused {
  readonly reason: Refusal | 'not_held'
  constructor(reason: RefusedFor['reason'], text: string) {
    super(text)
    this.reason = reason
  }
}
