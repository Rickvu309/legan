import { useState } from 'react'
import { Collection, Icon, Row } from '../../src/design-system'

export default function TeamDocuments() {
  const [tab, setTab] = useState('all')
  const docs = ['Launch brief', 'Brand guidelines', 'Pricing FAQ']
  const tabs = [{ id: 'all', label: 'All documents' }, { id: 'mine', label: 'Mine' }]
  return (
    <Collection as="section" title="Documents" tabs={tabs} value={tab} onChange={setTab}>
      {(tab === 'mine' ? docs.slice(1) : docs).map(name =>
        <Row key={name} title={name} leading={<Icon name="file" />} />
      )}
    </Collection>
  )
}
