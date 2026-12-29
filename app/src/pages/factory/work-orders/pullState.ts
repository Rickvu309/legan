import type { PullRequest } from '../../../../../shared/index.ts'
import type { Tone } from '../../../design-system/index.ts'

type Look = { words: string; tone: Tone }

const STATES: Record<PullRequest['state'], Look> = {
  open: { words: 'Open', tone: 'info' },
  merged: { words: 'Merged', tone: 'review' },
  closed: { words: 'Closed', tone: 'neutral' },
}

export const pullState = (state: string): Look => STATES[state as PullRequest['state']] ?? { words: 'Unknown state', tone: 'neutral' }
