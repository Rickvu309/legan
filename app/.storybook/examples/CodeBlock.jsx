import { CodeBlock } from '../../src/design-system'

export default function TeamQuery() {
  const query = `query Marketing {
    team(key: "MKT") {
      name
      issueCount
    }
  }`
  return <CodeBlock code={query} filename="team.graphql" lineNumbers />
}
