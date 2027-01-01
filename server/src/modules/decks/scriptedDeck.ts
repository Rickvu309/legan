import type { DeckEngine, DeckFile } from 'legan-deck-engine'

type Answer = { ok?: boolean; runId?: string; result?: unknown; problems?: unknown; advisories?: unknown; decks?: { deck: string }[] }
type Picture = { data: string }
type Part = { type: string; text?: string; data?: string }
type Reply = { result?: { isError?: boolean; content: Part[] } }

export async function scriptedDeck(engine: DeckEngine, name: string, scripts: readonly string[], onSlide: (n: number, answer: Answer, picture: Picture | undefined) => void = () => {}) {
  const held: { deck: DeckFile } = { deck: engine.start(name) }
  const session = engine.session({ id: 'scripted', deck: held.deck, onChange: async next => { held.deck = next } })

  async function call(tool: string, args: Record<string, unknown>) {
    const response = await session.fetch(new Request('https://legan.app/tools', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args } }),
    }))
    const text = await response.text()
    const { result } = JSON.parse(text.startsWith('{') ? text : /^data: (.*)$/m.exec(text)?.[1] ?? '{}') as Reply
    if (!result || result.isError) throw new Error(text.slice(0, 2000))
    const answer = JSON.parse(result.content.find(part => part.type === 'text')?.text ?? '{}') as Answer
    return { answer, picture: result.content.find((part): part is Part & Picture => part.type === 'image') }
  }

  const deck = (await call('airdesign_get_app_state', {})).answer.decks?.[0]?.deck
  let runId: string | undefined
  for (const [i, script] of scripts.entries()) {
    const { answer, picture } = await call('airdesign_execute', { deck, script, ...(runId && { runId }) })
    if (!answer.ok) throw new Error(JSON.stringify(answer))
    runId = answer.runId
    onSlide(i + 1, answer, picture)
  }
  const { answer: finding } = await call('airdesign_execute', { deck, script: 'findings()', runId })
  await call('airdesign_stop_run', { deck, runId })
  const checked = engine.check(held.deck)
  if (!checked) throw new Error('The engine does not accept the deck.')
  return { deck: checked, findings: finding.result }
}
