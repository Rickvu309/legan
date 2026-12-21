import { Button, DesignSystemProvider, EmptyState } from './design-system/index.ts'

const NO_NETWORK = { title: 'Legan can’t be reached', text: 'Check your connection, then try again.' }
const SERVER_TROUBLE = { title: 'Legan is having trouble right now', text: 'Your work is safe. Try again in a minute.' }

export const unavailableWords = (status: number) => (status ? SERVER_TROUBLE : NO_NETWORK)

export function Unavailable({ status = 0 }: { status?: number }) {
  const { title, text } = unavailableWords(status)
  return (
    <DesignSystemProvider>
      <main style={{ height: '100%' }}>
        <EmptyState title={title} text={text}>
          <Button kind="primary" autoFocus onClick={() => location.reload()}>Try again</Button>
        </EmptyState>
      </main>
    </DesignSystemProvider>
  )
}
