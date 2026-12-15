import { useState } from 'react'
import { ApprovalCard, RunStep, Stack, WorkSessionItem } from '../../src/design-system'

export default function ReviewDraft() {
  const [open, setOpen] = useState(true)
  const [decision, decide] = useState('pending')
  return (
    <Stack fullWidth>
      <WorkSessionItem title="Draft a project update" active={open}
        status={decision === 'pending' ? 'needs-review' : 'done'}
        subtitle={open ? 'Hide steps' : 'Show steps'} onClick={() => setOpen(!open)} />
      {open && <>
        <RunStep title="Read project activity" duration="3s">Found four closed issues.</RunStep>
        <ApprovalCard title="Publish the update?" status={decision}
          summary="All four changes are ready for Friday’s release."
          onApprove={() => decide('approved')} onReject={() => decide('rejected')} />
      </>}
    </Stack>
  )
}
