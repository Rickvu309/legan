import { useState } from 'react'
import { FilterPanel, ListTools, NothingFound, Row, listCount } from '../../src/design-system'

const NOUN = { one: 'work order', many: 'work orders' }
const NAMES = ['Send reminders from an hourly job', 'Skip invoices that are paid']

export default function WorkOrderSearch() {
  const [search, setSearch] = useState('')
  const [stage, setStage] = useState([])
  const shown = NAMES.filter(name => name.toLowerCase().includes(search.toLowerCase()))
  return (
    <>
      <ListTools noun={NOUN} search={search} onSearch={setSearch} filtersOn={stage.length ? 1 : 0}
        panel={at => <FilterPanel {...at} filters={[{ id: 'stage', label: 'Stage', options: [{ id: 'ready', label: 'Ready' }], values: stage, onChange: setStage }]} />} />
      {shown.map(name => <Row key={name} title={name} />)}
      {!shown.length && <NothingFound noun={NOUN} onClear={() => setSearch('')} />}
      <p>{listCount(shown.length, NAMES.length, NOUN)}</p>
    </>
  )
}
