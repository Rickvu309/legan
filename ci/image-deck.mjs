const { createEngine, missedPicture } = await import(new URL('src/modules/decks/engine.ts', `file://${process.cwd()}/`))
const ended = []
const log = { info: (event, fields) => ended.push({ event, ...fields }), warn: (event, fields) => ended.push({ event, ...fields }) }
const engine = createEngine({ working: 4, awake: 8, memoryMb: 700 }, log)
const deck = await engine.start('Image check')
let latest = deck
const call = async (name, args) => {
  const reply = await engine.request({
    runId: 'image', rev: 0, deck: async () => deck, open: async () => true, signal: undefined,
    request: { url: 'https://legan.app/api/decks/tools', method: 'POST', headers: [['content-type', 'application/json'], ['accept', 'application/json, text/event-stream'], ['mcp-protocol-version', '2025-06-18']], body: new TextEncoder().encode(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })) },
  })
  if (reply.changed) latest = reply.changed
  return { text: new TextDecoder().decode(reply.body), missed: missedPicture(reply.body) }
}
const open = /"deck\\?":\s*\\?"([\w-]+)/.exec((await call('airdesign_get_app_state', {})).text)?.[1]
const made = await call('airdesign_execute', {
  deck: open,
  script: 'const s = insert({ kind: "slide" }); insert({ parent: s, kind: "text", textStyle: "title", text: "Doanh thu tăng đều", box: { x: 120, y: 80, w: 1600, h: 80 } }); insert({ parent: s, kind: "block", block: "column", rows: [["2025", 158.5], ["2026", 176.4]], title: "", subtitle: "Doanh thu, tỷ đồng", box: { x: 120, y: 220, w: 1000, h: 640 } }); screenshot({ target: s })',
})
const [painted, pptx, pdf] = await Promise.all([engine.paint(latest), engine.file('pptx', latest), engine.file('pdf', latest)])
engine.close('image')
await new Promise(done => setTimeout(done, 300))
const head = bytes => new TextDecoder().decode(bytes.slice(0, 4))
console.log(JSON.stringify({ picture: made.text.includes('"type":"image"'), missed: made.missed, title: painted.slides.at(-1)?.title, chart: painted.slides.at(-1)?.charts?.[0]?.series[0]?.values, pptx: head(pptx), pdf: head(pdf), closed: ended.find(each => each.event === 'decks.process_ended') }))
engine.end()
process.exit()
