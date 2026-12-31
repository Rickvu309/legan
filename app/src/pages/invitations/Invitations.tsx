import type { ComponentProps } from 'react'
import { Join, SignedInAs } from '../../auth/join/Join.tsx'
import { Button, Panel, Spinner, Stack, Text } from '../../design-system/index.ts'
import './invitations.css'

type JoinProps = ComponentProps<typeof Join>
type Props = Pick<JoinProps, 'email' | 'onChangeEmail' | 'answer' | 'list' | 'leave'> & {
  inbox: JoinProps['inbox'] | 'expired' | null | undefined
  onRetry: () => void
}

export function Invitations({ inbox, onRetry, ...props }: Props) {
  return <Panel title="Invitations">
    <Stack gap={4} padding={5} align="center" className="personal-invitations">
      {inbox === undefined || inbox === 'expired' ? <Spinner /> : inbox === null ? <>
        <Text role="alert">Couldn’t load invitations.</Text>
        <Button onClick={onRetry}>Try again</Button>
        <SignedInAs email={props.email} onChangeEmail={props.onChangeEmail} />
      </> : <Join {...props} inbox={inbox} />}
    </Stack>
  </Panel>
}
