import { Button, DesignSystemProvider, LeganLogo, Text } from '../design-system/signin.ts'
import './consent.css'

export function Consent() {
  return (
    <DesignSystemProvider>
      <main className="consent">
        <div className="consent-col">
          <LeganLogo size={60} color="currentColor" />
          <Text as="h1" variant="title" tone="heading">Connecting agents to Legan isn’t open yet</Text>
          <Button kind="primary" size="lg" href="/">Go to Legan</Button>
        </div>
      </main>
    </DesignSystemProvider>
  )
}
