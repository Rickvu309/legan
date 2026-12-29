import { writeFileSync } from 'node:fs'
import { createDeckEngine, type DeckEngine, type DeckFile, type SourceSlide } from 'legan-deck-engine'
import { FACTORY_NAME, FACTORY_SLIDES } from './factoryDeck.ts'
import { LOOK } from './look.ts'
import { scriptedDeck } from './scriptedDeck.ts'

const PLAN_NAME = 'Tax alert plan'
const PLAN: readonly SourceSlide[] = [
  { layout: 'title' as const, title: PLAN_NAME, body: 'Kestrel Co, January 2027' },
  { layout: 'action' as const, title: 'Send one clear alert on Jan 15, then answer questions at the Jan 19 briefing', body: 'One email to 248 active clients\nEnglish and Vietnamese versions\nBriefing slides reuse the alert’s three changes' },
  { layout: 'chart' as const, title: 'Last year’s alert turned one in five opens into a follow-up call', chart: { label: 'Clients', unit: '', series: [{ label: 'Sent', value: 236 }, { label: 'Opened', value: 97 }, { label: 'Booked a call', value: 18 }] }, source: '2025 alert results' },
  { layout: 'action' as const, title: 'The decision we need today', body: 'Approve revision 2 so the alert goes out at 9:00 AM ICT on Jan 15' },
].map((slide, i) => ({ id: `plan-${i + 1}`, body: '', source: '', notes: '', ...slide }))

function sameNames(engine: DeckEngine, deck: DeckFile | null): DeckFile {
  const names = new Map<string, string>()
  const named = JSON.stringify(deck).replace(/\bm[0-9a-z]{11}(?=:\d)/g, was => {
    if (!names.has(was)) names.set(was, `demo${names.size + 1}`)
    return names.get(was)!
  })
  const checked = engine.check(JSON.parse(named))
  if (!checked) throw new Error('The engine does not accept the deck.')
  return checked
}

export async function demoDesigns(engine: DeckEngine): Promise<Record<string, DeckFile>> {
  return {
    'q1-launch-plan': sameNames(engine, await engine.fromSlides({ name: PLAN_NAME, slides: PLAN })),
    'mekong-dd-view': sameNames(engine, (await scriptedDeck(engine, FACTORY_NAME, FACTORY_SLIDES)).deck),
  }
}

export async function demoDeck(engine: DeckEngine, design: DeckFile) {
  const { width, height, slides } = await engine.paint(design)
  return {
    painting: { rev: 1, width, height, slides: slides.map(({ id, title, notes, html }) => ({ id, title, notes, html })) },
    pptx: Buffer.from(await engine.pptx(design)).toString('base64'),
  }
}

if (import.meta.main) {
  const [, , file] = process.argv
  if (!file) throw new Error('Name the file to write: node src/modules/decks/demoDecks.ts <file>')
  const engine = createDeckEngine({ look: LOOK })
  const made: Record<string, Awaited<ReturnType<typeof demoDeck>>> = {}
  for (const [id, design] of Object.entries(await demoDesigns(engine))) made[id] = await demoDeck(engine, design)
  writeFileSync(file, JSON.stringify(made) + '\n')
}
