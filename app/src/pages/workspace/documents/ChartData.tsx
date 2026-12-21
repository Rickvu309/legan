import { useId } from 'react'
import { Icon, Input } from '../../../design-system/index.ts'
import type { ChartPoint, Slide, SlideChart } from '../../../../../shared/index.ts'
import { DataRows, type RowField } from './DataRows.tsx'
import { CHART_POINTS, chartPoints, numberLocale } from './deckSlides.ts'

const POINT_FIELDS: RowField<ChartPoint>[] = [
  { id: 'label', label: 'Label', placeholder: 'Jan', get: p => p.label, set: (p, label) => ({ ...p, label }) },
  { id: 'value', label: 'Value', placeholder: '0', number: true, get: p => p.value, set: (p, value) => ({ ...p, value }) },
]
const blankPoint = (): ChartPoint => ({ label: '', value: 0 })

type Props = {
  slide: Slide
  onChange: (changes: { chart: SlideChart }) => void
}

export function ChartData({ slide, onChange }: Props) {
  const id = useId()
  const chart: SlideChart = slide.chart ?? { label: '', unit: '', series: [] }
  const set = (changes: Partial<SlideChart>) => onChange({ chart: { ...chart, series: chartPoints(chart), ...changes } })
  return (
    <section className="dk-data" aria-labelledby={id} data-chart-data={slide.id}>
      <h2 id={id} className="dk-data-title"><Icon name="dkLayoutChart" />Chart data</h2>
      <div className="dk-data-fields">
        <label className="dk-data-field">
          <span>Chart label</span>
          <Input size="sm" autoComplete="off" value={chart.label} placeholder="What the bars measure" onChange={e => set({ label: e.target.value })} />
        </label>
        <label className="dk-data-field dk-data-unit">
          <span>Unit</span>
          <Input size="sm" autoComplete="off" value={chart.unit} placeholder="None" onChange={e => set({ unit: e.target.value })} />
        </label>
      </div>
      <DataRows label="Chart points" noun="Point" rows={chartPoints(chart)} fields={POINT_FIELDS} blank={blankPoint} max={CHART_POINTS} locale={numberLocale(slide)}
        onChange={series => set({ series })} />
    </section>
  )
}
