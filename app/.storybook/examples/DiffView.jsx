import { DiffView } from '../../src/design-system'

export default function PricingCopy() {
  return (
    <DiffView filename="pricing.md" hunks={[{
      header: '@@ -3,2 +3,2 @@',
      lines: [
        { type: 'context', oldNum: 3, newNum: 3, text: '## Trial' },
        { type: 'remove', oldNum: 4, text: 'Start a free trial.' },
        { type: 'add', newNum: 4, text: 'Try all plans free for 14 days.' },
      ],
    }]} />
  )
}
