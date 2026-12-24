import { writeFileSync } from 'node:fs'
import { createDeckEngine } from 'legan-deck-engine'
import { LOOK } from './look.ts'
const NAME = 'Second kitchen: board deck'

const [OUT, pictures] = process.argv.slice(2)
if (!OUT) throw new Error('Say where the deck goes: node src/modules/decks/sample-deck.mjs src/modules/documents/sampleDeck.json [folder for pictures]')

const SLIDES = [
  `
update({ target: "s:3", fill: "#0e4a2e", notes: "This is a decision paper. The answer is on the next slide." })
update({ target: "s:4", text: "A second kitchen for the bakery", color: "#ffffff", size: 104, lineHeight: 1.08, box: { x: 120, y: 490, w: 800 } })
update({ target: "s:5", text: "For the board", color: "#cfe0d4", size: 40, box: { x: 120, y: 640, w: 800, h: 60 } })
const arch = "M0 1 L0 0.42 C0 0.14 0.2 0 0.5 0 C0.8 0 1 0.14 1 0.42 L1 1 Z"
const oven = (name, x, look) => insert({ parent: "s:3", kind: "path", name, d: arch, box: { x, y: 340, w: 320, h: 400 }, ...look })
oven("First kitchen", 1100, { fill: "#cfe0d4", stroke: "none" })
oven("Second kitchen", 1480, { fill: "none", stroke: "#cfe0d4", strokeWidth: 6, dash: "dash" })
screenshot({ target: "s:3" })`,
  `
const s = insert({ kind: "slide", notes: "48,000 divided by 2,500 is 19.2, so the kitchen pays for itself in about 19 months. The last line is the main risk." })
insert({ parent: s, kind: "text", textStyle: "title", text: "Open the second kitchen: it pays for itself in about 19 months", box: { x: 120, y: 96, w: 1680, h: 80 } })
const facts = [["$48,000", "to set up"], ["$2,500", "more each month after costs"], ["2 cafés", "are ready to order every day"]]
facts.forEach(([figure, words], i) => {
  const x = 120 + i * 572
  insert({ parent: s, kind: "shape", shape: "roundRect", radius: 20, fill: "background2", stroke: "none", box: { x, y: 330, w: 536, h: 360 } })
  insert({ parent: s, kind: "text", textStyle: "bigNumber", text: figure, color: "accent1", size: 104, box: { x: x + 44, y: 400, w: 460, h: 130 } })
  insert({ parent: s, kind: "text", textStyle: "body", text: words, size: 32, box: { x: x + 44, y: 560, w: 460, h: 90 } })
})
insert({ parent: s, kind: "text", textStyle: "heading", text: "The main risk", size: 32, box: { x: 120, y: 772, w: 420, h: 50 } })
insert({ parent: s, kind: "text", textStyle: "body", text: "If added sales are a fifth lower, only about $480 a month is left. Orders from both cafés come first.", size: 32, box: { x: 692, y: 772, w: 1108, h: 100 } })
screenshot({ target: s })`,
  `
const s = insert({ kind: "slide", notes: "Thursday to Saturday there is no room for one more tray, so new orders have to wait or be refused." })
insert({ parent: s, kind: "text", textStyle: "title", text: "The ovens are full from Thursday to Saturday", box: { x: 120, y: 96, w: 1680, h: 80 } })
insert({ parent: s, kind: "block", block: "column", box: { x: 120, y: 270, w: 1080, h: 660 }, title: "", subtitle: "Oven space used, % of what fits", rows: [["Mon", 78], ["Tue", 84], ["Wed", 96], ["Thu", 100], ["Fri", 100], ["Sat", 100]], focus: "", suffix: "%", source: "" })
insert({ parent: s, kind: "text", textStyle: "heading", text: "Two cafés asked for daily deliveries last month", size: 44, lineHeight: 1.2, box: { x: 1300, y: 400, w: 500, h: 170 } })
insert({ parent: s, kind: "text", textStyle: "body", text: "The bakery had to turn both down.", size: 32, box: { x: 1300, y: 530, w: 500, h: 90 } })
screenshot({ target: s })`,
  `
const s = insert({ kind: "slide", notes: "14,000 less 2,200, 5,400 and 3,900 leaves 2,500." })
insert({ parent: s, kind: "text", textStyle: "title", text: "Added sales cover the new costs each month", box: { x: 120, y: 96, w: 1680, h: 80 } })
insert({ parent: s, kind: "block", block: "table", box: { x: 120, y: 280, w: 1080, h: 560 }, title: "", rows: [["Item", "Each month"], ["Added sales", "$14,000"], ["Rent", "$2,200"], ["Wages", "$5,400"], ["Ingredients", "$3,900"], ["Left after costs", "$2,500"]], widths: [3, 1], focus: "Left after costs", source: "" })
insert({ parent: s, kind: "text", textStyle: "bigNumber", text: "$2,500", color: "accent1", size: 120, box: { x: 1300, y: 390, w: 500, h: 150 } })
insert({ parent: s, kind: "text", textStyle: "body", text: "is left each month after rent, wages and ingredients.", size: 32, box: { x: 1300, y: 560, w: 480, h: 90 } })
screenshot({ target: s })`,
  `
const s = insert({ kind: "slide", notes: "Take the three decisions in this order. The lease waits for the written orders." })
insert({ parent: s, kind: "text", textStyle: "title", text: "The decisions we need today", box: { x: 120, y: 96, w: 1680, h: 80 } })
const asks = ["Approve $48,000 for the second kitchen", "Sign the lease only with the right to leave after one year", "Start once both cafés have ordered in writing"]
asks.forEach((words, i) => {
  const y = 300 + i * 200
  insert({ parent: s, kind: "shape", shape: "ellipse", fill: "accent1", stroke: "none", text: String(i + 1), color: "#ffffff", size: 44, weight: "Bold", align: "center", box: { x: 120, y, w: 104, h: 104 } })
  insert({ parent: s, kind: "text", textStyle: "body", text: words, size: 44, alignV: "center", box: { x: 272, y, w: 1400, h: 104 } })
})
screenshot({ target: s })`,
]

const engine = createDeckEngine({ look: LOOK })
const held = { deck: engine.start(NAME) }
const session = engine.session({ id: 'sample', deck: held.deck, onChange: async next => { held.deck = next } })

async function call(name, args) {
  const response = await session.fetch(new Request('https://legan.app/tools', {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  }))
  const text = await response.text()
  const { result } = JSON.parse(text.startsWith('{') ? text : /^data: (.*)$/m.exec(text)[1])
  if (!result || result.isError) throw new Error(text.slice(0, 2000))
  const words = result.content.flatMap(part => (part.type === 'text' ? [part.text] : []))
  return { answer: JSON.parse(words[0]), pictures: result.content.filter(part => part.type === 'image') }
}

const { answer: { decks: [{ deck }] } } = await call('airdesign_get_app_state', {})
let runId
for (const [i, script] of SLIDES.entries()) {
  const { answer, pictures: [picture] } = await call('airdesign_execute', { deck, script, ...(runId && { runId }) })
  if (!answer.ok) throw new Error(JSON.stringify(answer))
  runId = answer.runId
  process.stdout.write([i + 1, JSON.stringify({ problems: answer.problems, advisories: answer.advisories })].join(' ') + '\n')
  if (pictures && picture) writeFileSync(`${pictures}/slide-${i + 1}.jpg`, Buffer.from(picture.data, 'base64'))
}
const { answer: finding } = await call('airdesign_execute', { deck, script: 'findings()', runId })
process.stdout.write([JSON.stringify(finding.result)].join(' ') + '\n')
await call('airdesign_stop_run', { deck, runId })
if (!engine.check(held.deck)) throw new Error('The engine does not accept the deck.')
writeFileSync(OUT, JSON.stringify(held.deck) + '\n')
