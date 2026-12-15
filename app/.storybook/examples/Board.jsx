import { useState } from 'react'
import { Board, BoardCard, BoardColumn, StatusIcon } from '../../src/design-system'

export default function ReviewQueue() {
  const [selected, setSelected] = useState('MKT-17')
  const columns = [
    { id: 'todo', title: 'Todo', issues: [['MKT-18', 'Write the FAQ'], ['MKT-19', 'Check links']] },
    { id: 'in-review', title: 'In review', issues: [['MKT-17', 'Approve the brief']] },
  ]
  return (
    <Board>
      {columns.map(column =>
        <BoardColumn key={column.id} title={column.title} count={column.issues.length}
          glyph={<StatusIcon status={column.id} />}>
          {column.issues.map(([id, title]) =>
            <BoardCard key={id} id={id} title={title} status={column.id}
              selected={selected === id} onClick={() => setSelected(selected === id ? null : id)} />
          )}
        </BoardColumn>
      )}
    </Board>
  )
}
