import type { DeckLook } from 'legan-deck-engine'

export const DECK_FONT = 'Calibri'

export const LOOK: DeckLook = {
  font: DECK_FONT,
  screenFont: 'Calibri,&#x27;Legan Page&#x27;,sans-serif',
  boldStyles: ['display', 'bigNumber', 'title', 'heading', 'label'],
  colors: {
    background: '#ffffff',
    background2: '#eef2ea',
    text: '#2f2f31',
    text2: '#5c5c5e',
    accent1: '#077045',
    accent2: '#a27825',
    accent3: '#3a75af',
    accent4: '#eb9384',
    accent5: '#763c72',
    accent6: '#9aa09c',
    link: '#0e4a2e',
    positive: '#077045',
    negative: '#914237',
    total: '#0e4a2e',
  },
}

export const picturesRule = (atOnce: number | null): string | null =>
  atOnce === null ? null : `When you look at slides, take pictures of at most ${atOnce} slides in one call. You see only the first ${atOnce} pictures of an answer; take the others in the next call.`
