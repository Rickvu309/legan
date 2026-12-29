import type { Slide } from '../../../../../shared/index.ts'
import { chartValueText, chartValuesShown } from './deckSlides.ts'

const same = (text: string) => text.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase()

function names(label: string, unit: string) {
  const text = same(label), word = same(unit)
  if (text === word || text.includes(`(${word})`) || text.includes(`[${word}]`)) return true
  const open = text.replace(/[)\]]$/, '')
  return open.endsWith(word) && /(?:[,:;/]\s*|\s\p{Pd}\s*|\s(?:in|bằng)\s)$/u.test(open.slice(0, open.length - word.length))
}

export function chartWords(slide: Slide) {
  const label = slide.chart?.label ?? ''
  const unit = slide.chart?.unit.trim() ?? ''
  if (!chartValueText(0, unit, 'vi-VN').startsWith('0\u00a0')) {
    const shown = chartValuesShown(slide)
    return { label, value: (value: number) => ({ number: shown(value), unit: '' }) }
  }
  const bare = chartValuesShown({ ...slide, chart: { ...slide.chart!, unit: '' } })
  return {
    label: !label.trim() ? unit : names(label, unit) ? label : `${label.trim()} (${unit})`,
    value: (value: number) => ({ number: bare(value), unit: '\u00a0' + unit }),
  }
}
