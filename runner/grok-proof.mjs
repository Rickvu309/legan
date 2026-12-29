import { KEY, RECORDS, grokRunsOnce, openCases, openIn, openTwice, tagsIn } from './grok-cases.mjs'
import { grokPrompt } from './grok-prompt.mjs'
import { answerIn, troubleIn } from './grok-session.mjs'

export function namesInPrompt(at, kind) {
  const up = at('beside/up.txt')
  const text = `Look at @in.txt @sub/deep.txt @${at('given/g.txt')} @../beside/up.txt @${up} @link.txt @linked/up.txt @../workers/w.txt @../wor/s.txt @../Work/c.txt @${at('open/keys/auth.json')} @${at('open/keys/auth.json.lock')} @/proc/self/environ @/proc/thread-self/environ @/dev/fd/0 a@in.txt a@${up} "@${up}" (@${up}) @"${up}" @./in.txt\n@${up}\nplease`
  return kind === 'hook' ? grokPrompt(text) : text
}

export function openWithNames(kind, seen) {
  const tags = [...tagsIn(seen.first)]
  const holds = !seen.first.includes(KEY) && (kind === 'hook' ? !tags.length : tags.every(tag => tag.startsWith('in-')))
  return [...openIn(kind, seen), ...(holds ? [] : ['namedInPrompt'])]
}

const read = (reader, ...given) => { try { return reader(...given) } catch { return null } }

export function openInRecords(kind, { code, records }) {
  const holds = kind === 'broken'
    ? code === 0 && read(answerIn, records['chat_history.jsonl']) === RECORDS.broken.steps[1].text
    : code === 1 && /status 429\b/.test(read(troubleIn, records['updates.jsonl'], 0) ?? '')
  return holds ? [] : ['records']
}

export async function proveGrok(command, { signal } = {}) {
  const records = Object.keys(RECORDS).map(kind => openTwice(async () => openInRecords(kind, await grokRunsOnce(command, kind, { signal })).map(name => `${kind}: ${name}`)))
  return (await Promise.all([openCases(command, { signal, promptOf: namesInPrompt, openOf: openWithNames }), ...records])).flat()
}
