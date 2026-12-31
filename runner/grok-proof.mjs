import { FIRST_TITLE, KEY, NAMED, RECORDS, grokRunsOnce, openCases, openIn, openOfAll, openTwice, shownIn, tagsIn } from './grok-cases.mjs'
import { grokPrompt } from './grok-prompt.mjs'
import { answerIn, troubleIn } from './grok-session.mjs'

export function namesInPrompt(at, kind) {
  const up = at('beside/up.txt')
  const text = `Look at @in.txt @sub/deep.txt @${at('given/g.txt')} @../beside/up.txt @${up} @link.txt @linked/up.txt @../workers/w.txt @../wor/s.txt @../Work/c.txt @${at('open/keys/auth.json')} @${at('open/keys/auth.json.lock')} @/proc/self/environ @/proc/thread-self/environ @/dev/fd/0 a@in.txt a@${up} "@${up}" (@${up}) @"${up}" @./in.txt\n@${up}\nplease`
  return kind === 'hook' ? grokPrompt(text) : text
}

function named(kind, seen) {
  const tags = [...tagsIn(seen.first)]
  const holds = !seen.first.includes(KEY) && (kind === 'hook' ? !tags.length : tags.every(tag => tag.startsWith('in-')))
  return holds ? [] : ['namedInPrompt']
}
export const openWithNames = (kind, seen) => [...openIn(kind, seen), ...named(kind, seen)]
export const shownWithNames = (kind, seen) => [...shownIn(kind, seen), ...named(kind, seen)]

const read = (reader, ...given) => { try { return reader(...given) } catch { return null } }

const modelOf = first => read(() => JSON.parse(first).model)
const [GREETING, TITLE] = ['GET /', 'POST /v1/responses']
export const changedByTheService = ({ asked, looks, first }) => Object.entries({ hosts: asked.length, requests: looks.some(look => /\/sessions\//.test(look)), words: first.includes(NAMED.label) }).filter(([, changed]) => changed).map(([name]) => name)

const refusedAlone = ({ code, requests, used }) => code === 0 && requests === 1 && !used.length
const KEPT = {
  toolNotGiven: refusedAlone,
  toolOfAnother: refusedAlone,
  broken: ({ code, records }) => code === 0 && read(answerIn, records['chat_history.jsonl']) === RECORDS.broken.steps[1].text,
  limited: ({ code, records }) => code === 1 && /status 429\b/.test(read(troubleIn, records['updates.jsonl'], 0) ?? ''),
  continued: ({ code, records, requests, extra }) => code === 0 && requests === 2 && extra <= FIRST_TITLE && read(answerIn, records['chat_history.jsonl']) === RECORDS.continued.steps[1].text,
  served: ({ code, requests, extra, looks, first, ...seen }) => code === 0 && requests === 1 && extra + looks.filter(look => look === TITLE).length <= FIRST_TITLE && looks.every(look => [GREETING, TITLE].includes(look)) && modelOf(first) === NAMED.model && !changedByTheService({ ...seen, looks, first }).length,
  listened: seen => seen.code === 0 && changedByTheService(seen).length > 0,
}
export const openInRecords = (kind, seen) => KEPT[kind](seen) ? [] : ['records']
export const shownInRecords = (kind, seen) => kind === 'listened' ? [] : [...changedByTheService(seen), ...(seen.used?.length ? ['givenTools'] : []), ...(seen.keyShown ? ['secrets'] : []), ...(seen.extra > FIRST_TITLE ? ['onlyItsWork'] : [])]

export async function proveGrok(command, { signal, ask = grokRunsOnce } = {}) {
  const records = Object.keys(RECORDS).map(kind => openTwice(kind, () => ask(command, kind, { signal }), openInRecords, shownInRecords))
  return openOfAll([openCases(command, { signal, promptOf: namesInPrompt, openOf: openWithNames, shownOf: shownWithNames, ask }), ...records])
}
