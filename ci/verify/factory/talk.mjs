export function talkStep(prompt) {
  if (/ wrote the question, not the person and not Legan\.[^\n]*\nThe question:\n/.test(prompt)) return 'answers'
  if (/^chat-[^\n]* has answered your question\.[^\n]* Its answer:/m.test(prompt)) return 'goes_on'
  return /\[stand-in:talk:(keeps|asks)\\?\]/.exec(prompt)?.[1] ?? null
}

export async function talk(step, { prompt, use, remembered }) {
  if (step === 'keeps') return 'I keep both in mind.'
  if (step === 'goes_on') return `Later: ${/^The \w+ is in box \d+\.$/m.exec(prompt.slice(prompt.indexOf(' Its answer:')))?.[0]}`
  if (step === 'answers') {
    const [, goods, shop, isSlow] = /^Where is the (\w+) in the shop (\w+)\?( Take 47 seconds\.)?$/m.exec(prompt.slice(prompt.lastIndexOf('\nThe question:\n'))) ?? []
    if (isSlow) await new Promise(done => setTimeout(done, 47_000))
    const told = new RegExp(`Remember the shop ${shop}: .*`).exec(remembered)?.[0] ?? ''
    const place = new RegExp(`the ${goods} is in (box \\d+)`).exec(told)?.[1]
    return place ? `The ${goods} is in ${place}.` : 'Nobody told me that in this conversation.'
  }
  const shop = /about the shop (\w+)/.exec(prompt)[1]
  const words = `Remember the shop ${shop}`
  const found = await use('find_chats', { words })
  const name = /\b(chat-[a-z0-9]{1,8}) ·/.exec(found.split('\n\n').find(chat => chat.includes(`${words}:`)))?.[1]
  if (!name) throw new Error(`find_chats has no chat with “${words}”`)
  if (/ It needs long for its answer\.$/m.test(prompt)) {
    const said = await use('message_chat', { messages: [{ chat: name, message: `Where is the tea in the shop ${shop}? Take 47 seconds.`, kind: 'ask' }] })
    if (!said.startsWith(`${name} has the question, but no answer yet.`)) throw new Error(said)
    return 'I go on when the answer is there.'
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
