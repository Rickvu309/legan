import { Card, Cards } from '../../src/design-system'

export default function SeeAlso() {
  return (
    <Cards>
      <Card title="Quickstart" href="#/get-started/quickstart" icon="book">Send your first request and get a document back.</Card>
      <Card title="Email" href="#/channels/email" icon="mail">Send work to Legan from your inbox.</Card>
    </Cards>
  )
}
