import { useState } from 'react'
import { SegmentedControl, Stack, Text } from '../../src/design-system'

export default function ReportingPeriod() {
  const [period, setPeriod] = useState('week')
  return (
    <Stack gap={3} align="center">
      <SegmentedControl label="Reporting period" value={period} onChange={setPeriod}
        options={[{ id: 'week', label: 'This week' }, { id: 'month', label: 'This month' }]} />
      <Text role="status">{period === 'week' ? 7 : 28} issues completed</Text>
    </Stack>
  )
}
