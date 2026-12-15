import { Button, Tooltip, copyWithToast } from '../../src/design-system'

export default function CopyIdentifier() {
  return (
    <Tooltip label="Copy issue ID">
      <Button icon="copy" onClick={() => copyWithToast('MKT-17', 'Issue ID copied')}>
        MKT-17
      </Button>
    </Tooltip>
  )
}
