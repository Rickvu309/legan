import { runTools } from './chat.mjs'

const ONLY_THERE = 'mcp__legan__continue_work'
const TAG = /\[stand-in:bot:([a-z]+)\\?\]/g
const QUESTIONS = 'Answer these now'
const ITEM = /^\s*- ([A-Z][A-Z0-9]*-\d+) /gm

export const BOT = {
  waiting: 'answers with the lines of “Now”, as the prompt gave them',
  shorter: 'gives the person’s message to the one item that “Now” names',
}

const asked = prompt => prompt.split(QUESTIONS).at(-1)

export const botStep = (prompt, allowed = '') => (allowed.split(' ').includes(ONLY_THERE) ? [...asked(prompt).matchAll(TAG)].at(-1)?.[1] ?? null : null)

export const messageOf = prompt => [...asked(prompt).matchAll(/\bmessage (ent_\w+):/g)].at(-1)?.[1] ?? null

export const nowOf = prompt => /\nNow, as of [^\n]*:\n<<<MATERIAL [^\n]*\n([\s\S]*?)\n<<<END /.exec(prompt)?.[1] ?? null

const TURNS = {
  async waiting(use, prompt) {
    const now = nowOf(prompt)
    if (!now) throw new Error('the prompt has no “Now”')
    return `This is what I see:\n\n${now}`
  },
  async shorter(use, prompt) {
    const items = [...new Set([...(nowOf(prompt) ?? '').matchAll(ITEM)].map(found => found[1]))]
    if (items.length !== 1) throw new Error(`“Now” names ${items.length} items, not one: ${items.join(', ')}`)
    await use('continue_work', { item: items[0], messages: [messageOf(prompt)] })
    return `You mean the memo on ${items[0]}.`
  },
}

export const doTurn = (step, prompt, args, report) => runTools(args, report, use => {
  if (!Object.hasOwn(TURNS, step)) throw new Error(`it has no conversation step "${step}", only ${Object.keys(TURNS).join(', ')}`)
  return TURNS[step](use, prompt)
})
