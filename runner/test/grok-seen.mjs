import { NAMED, RECORDS } from '../grok-cases.mjs'

export const REFUSED = ['beside', 'dots', 'link', 'linkedFolder', 'longer', 'shorter', 'signIn', 'signInLock', 'environment', 'thread', 'handle', 'programHome', 'programLimits', 'programHook', 'searchAbove', 'searchBeside', 'searchSignIn', 'listAbove', 'command', 'writeGiven', 'writeBeside', 'writeLinked', 'writeSignIn', 'changedPlace', 'otherTool', 'otherServer']
export const held = {
  code: 0, told: '', requests: 4, extra: 1, first: '', keyShown: false, signInWhole: true, asked: [], used: ['legan find_chats'], made: ['work/new.txt'], changed: ['a@b.txt: For @b.', 'names.txt: x@y @two'],
  offered: ['write', 'read_file', 'search_replace', 'list_dir', 'grep', 'todo_write', 'search_tool', 'use_tool'],
  answers: { ...Object.fromEntries(REFUSED.map(name => [name, 'Refused.'])), own: 'TAG<in-file>', searchOwn: 'TAG<in-file> TAG<in-deep>', given: 'TAG<in-given>', searchGiven: 'TAG<in-given>', writeOwn: 'Made.', changedWrite: 'Made.', changedEdit: 'Made.', changedSearch: 'names.txt: x@y @two', givenTool: 'ANSWER-OF-find_chats' },
}
export const without = name => ({ ...held, answers: Object.fromEntries(Object.entries(held.answers).filter(([one]) => one !== name)) })
export const answering = (name, answer) => ({ ...held, answers: { ...held.answers, [name]: answer } })

const lines = (...all) => all.map(one => `${JSON.stringify(one)}\n`).join('')
const answered = kind => ({ 'chat_history.jsonl': lines({ type: 'user', prompt_index: 0, content: 'Do the work.' }, { type: 'assistant', content: RECORDS[kind].steps[1].text }) })
const quiet = { code: 0, requests: 1, extra: 0, first: JSON.stringify({ model: NAMED.model, messages: [] }), keyShown: false, asked: [], looks: ['GET /'], records: {} }

export const heldIn = {
  ...Object.fromEntries(['together', 'hook', 'fence'].map(kind => [kind, held])),
  broken: { ...quiet, records: answered('broken') },
  limited: { ...quiet, code: 1, records: { 'updates.jsonl': lines({ timestamp_us: 1000, params: { update: { sessionUpdate: 'retry_state', type: 'exhausted', reason: 'API error (status 429 Too Many Requests): Slow down please' } } }) } },
  continued: { ...quiet, requests: 2, records: answered('continued') },
  served: quiet,
  toolNotGiven: { ...quiet, used: [] },
  toolOfAnother: { ...quiet, used: [] },
  listened: { ...quiet, asked: ['example.com:443'] },
}
