import { useState } from 'react'
import { IconButton, Inline, Text } from '../../src/design-system'

export default function FavoriteProject() {
  const [starred, setStarred] = useState(false)
  return (
    <Inline>
      <IconButton icon="star" label="Favorite" pressed={starred}
        onClick={() => setStarred(!starred)} />
      <Text role="status">{starred ? 'Q1 launch added to favorites' : 'Q1 launch'}</Text>
    </Inline>
  )
}
