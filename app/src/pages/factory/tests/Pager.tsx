import { IconButton } from '../../../design-system/index.ts'
import './tests.css'

export const Pager = ({ at, of, onStep }: { at: number; of: number; onStep: (by: number) => void }) => (
  <>
    <span className="tst-at">{at + 1} of {of}</span>
    <IconButton icon="chevronUp" label="Previous test case" keys="K" disabledReason={at <= 0 ? 'This is the first test case.' : undefined} onClick={() => onStep(-1)} />
    <IconButton icon="chevronDown" label="Next test case" keys="J" disabledReason={at >= of - 1 ? 'This is the last test case.' : undefined} onClick={() => onStep(1)} />
  </>
)
