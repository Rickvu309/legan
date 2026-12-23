import type { ComponentProps } from 'react'
import { Button, Tooltip } from '../../../design-system/index.ts'

type ReasonButtonProps = ComponentProps<typeof Button> & { reason: string | null | undefined }

export const ReasonButton = ({ reason, ...props }: ReasonButtonProps) => (
  <Tooltip tap label={reason ?? ''}><Button {...props} disabledReason={reason} /></Tooltip>
)
