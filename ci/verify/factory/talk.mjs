export const ASKERS = ['asks', 'files', 'reviews', 'insists', 'stopped', 'queues']

export function talkStep(prompt) {
  const asked = / wrote the question, not the person and not Legan\.[^\n]*\n(The question|The text to review, or what changed):\n/.exec(prompt)?.[1]
  if (asked) return asked === 'The question' ? 'answers' : 'checks'
  if (/^chat-[^\n]* has answered your question\.[^\n]* Its answer:/m.test(prompt)) return 'goes_on'
  if (/^About the chats that you asked\. Legan wrote these lines/m.test(prompt)) return 'hears'
  return /\[stand-in:talk:(keeps|asks|files|reviews|insists|stopped|queues)\\?\]/.exec(prompt)?.[1] ?? null
}

export async function talk(step, { prompt, use, remembered }) {
  if (step === 'keeps') return 'I keep both in mind.'
  if (step === 'goes_on') return `Later: ${/^The \w+ is in box \d+\.$/m.exec(prompt.slice(prompt.indexOf(' Its answer:')))?.[0]}`
  if (step === 'answers') {
    const files = [...prompt.matchAll(/^The file “([^”]+)”:\n(?:[^<\n][^\n]*\n)?<<<[^\n]*\n([^\n]+)/gm)]
    if (files.length) return files.map(([, name, line]) => `${name} begins with “${line}”.`).join(' ')
    const [, goods, shop, isSlow] = /^Where is the (\w+) in the shop (\w+)\?( Take 47 seconds\.)?$/m.exec(prompt.slice(prompt.lastIndexOf('\nThe question:\n'))) ?? []
    if (isSlow) await new Promise(done => setTimeout(done, 47_000))
    const saved = prompt.includes('\nThe conversation:\n') ? prompt.slice(prompt.indexOf('\nThe conversation:\n')) : ''
    const told = new RegExp(`Remember the shop ${shop}: .*`).exec(remembered || saved)?.[0] ?? ''
    const place = new RegExp(`the ${goods} is in (box \\d+)`).exec(told)?.[1]
    return place ? `The ${goods} is in ${place}.` : 'Nobody told me that in this conversation.'
  }
  if (step === 'checks') {
    const text = prompt.slice(prompt.lastIndexOf('\nThe text to review, or what changed:\n'))
    const shop = /The offer for the shop (\w+)/.exec(text)[1]
    if (text.includes('Take your time.')) await new Promise(() => setInterval(() => {}, 1000))
    const needs = new RegExp(`An offer for the shop ${shop} needs ([^.]+)\\.`).exec(remembered)?.[1].match(/\b(?:price|day)\b/g) ?? []
    const before = /^The points you left open\.[^\n]*\n([^]*?)\n\n/m.exec(prompt)?.[1] ?? ''
    let next = Number(/a new point gets a number from (\d+) on/.exec(prompt)?.[1] ?? 1)
    const points = needs.filter(need => !text.includes(`The ${need} is `)).map(need => `${new RegExp(`(\\d+)\\. The ${need} `).exec(before)?.[1] ?? next++}. The ${need} is missing.`)
    return points.length ? `I read the offer.\n\nOpen points:\n${points.join('\n')}` : 'The offer has all that it needs.\n\nAgreed'
  }
  if (step === 'hears') return `I heard: ${/^chat-[a-z0-9]+ [^\n]+/m.exec(prompt.slice(prompt.lastIndexOf('About the chats that you asked.')))?.[0] ?? 'nothing'}`
  const shop = /about the shop (\w+)/.exec(prompt)[1]
  const isTold = step === 'asks' || step === 'files'
  const words = isTold ? `Remember the shop ${shop}` : `An offer for the shop ${shop} needs`
  const found = await use('find_chats', { words })
  const name = /\b(chat-[a-z0-9]{1,8}) ·/.exec(found.split('\n\n').find(chat => chat.includes(isTold ? `${words}:` : words)))?.[1]
  if (!name) throw new Error(`find_chats has no chat with “${words}”`)
  if (/ It needs long for its answer\.$/m.test(prompt)) {
    const said = await use('message_chat', { messages: [{ chat: name, message: `Where is the tea in the shop ${shop}? Take 47 seconds.`, kind: 'ask' }] })
    if (!said.startsWith(`${name} has the question, but no answer yet.`)) throw new Error(said)
    return 'I go on when the answer is there.'
  }
  if (step === 'files') {
    const files = / with the files (\S+) and (\S+)\.$/m.exec(prompt).slice(1)
    const said = await use('message_chat', { messages: [{ chat: name, message: 'How does each of these files begin?', kind: 'ask', files }] })
    if (!said.startsWith(`${name} answered.`)) throw new Error(said)
    return `From that chat: ${said.slice(said.indexOf('\n\n')).trim()}`
  }
  if (step !== 'asks') {
    const send = (message, kind = 'review') => use('message_chat', { messages: [{ chat: name, message, kind }] })
    let text = `The offer for the shop ${shop}: forty boxes of tea.`
    if (step === 'stopped' || step === 'queues') {
      const waits = step === 'queues' && await send(`Write the offer for the shop ${shop} on a card.`, 'work')
      if (waits && !waits.includes('It still does something else')) throw new Error(waits)
      const [first, second] = [await send(`${text} Take your time.`), await send(text).catch(error => error.message)]
      return `First: ${first} Then: ${second}`
    }
    for (;;) {
      const said = await send(text)
      if (!said.startsWith(`${name} answered.`)) throw new Error(said)
      if (said.includes('The review is done.')) return `We agree: ${text}`
      if (said.includes('The review is over without agreement')) return 'We don’t agree. You decide.'
      const missing = [...said.matchAll(/^\d+\. The (\w+) is missing\.$/gm)].map(([, need]) => need)
      text += step === 'insists' ? ` No ${missing.join(' and no ')}, because the shop asks us first.` : missing.map(need => ` The ${need} is ${{ price: '700', day: '3 May' }[need]}.`).join('')
    }
  }
  const answers = []
  for (const goods of ['tea', 'rice']) {
    const said = await use('message_chat', { messages: [{ chat: name, message: `Where is the ${goods} in the shop ${shop}?`, kind: 'ask' }] })
    if (!said.startsWith(`${name} answered.`)) throw new Error(said)
    answers.push(said.slice(said.indexOf('\n\n')).trim())
  }
  return `Together: ${answers.join(' ')}`
}

export function rememberedIn(calls, session) {
  const own = calls.filter(call => session && call.session === session && call.prompt)
  const from = own.find(({ resume }) => resume && resume !== session)?.resume
  return [...(from ? [rememberedIn(calls, from)] : []), ...own.map(({ prompt }) => prompt)].join('\n')
}

export const toldText = (shop, { tea, rice }) => `[stand-in:talk:keeps] Remember the shop ${shop}: the tea is in box ${tea}, and the rice is in box ${rice}.`
export const askText = shop => `[stand-in:talk:asks] Ask my chat about the shop ${shop} where the tea and the rice are.`
export const slowText = shop => `[stand-in:talk:asks] Ask my chat about the shop ${shop} where the tea is. It needs long for its answer.`
export const laterText = ({ tea }) => `Later: The tea is in box ${tea}.`
export const togetherText = ({ tea, rice }) => `Together: The tea is in box ${tea}. The rice is in box ${rice}.`
export const needsText = (shop, ...needs) => `[stand-in:talk:keeps] An offer for the shop ${shop} needs ${needs.map(need => `a ${need}`).join(' and ')}.`
export const reviewText = (shop, how = 'reviews') => `[stand-in:talk:${how}] Let my chat about the shop ${shop} review the offer.`
