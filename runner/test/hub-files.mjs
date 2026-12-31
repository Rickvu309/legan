export const TEMP = '.123.tmp'

export const HUB_LOGS = ['hub.log', 'hub.log.1', 'hub.log.lock', 'hub.log.next', 'hub.log.1.next']

export const HUB_FILES = [
  ...['hub', 'accounts', 'callers', 'joined', 'forgotten', 'invites', 'guests', 'limits', 'live', 'background', 'asked', 'seen', 'usage-sent', 'wait', 'heard', 'usage/ledger', 'usage/days/2026-12-24'].flatMap(name => [`${name}.json`, `${name}.json${TEMP}`]),
  'errors.log', 'guests.ended.json', 'limits.ended.json', 'usage/stopped', 'lists.lock.12', 'lists.0b6f3c1e-7d2a-4c58-9e10-5a4b3c2d1e0f.tmp', 'lists.0b6f3c1e-7d2a-4c58-9e10-5a4b3c2d1e0f.tmp.123.tmp', 'usage/records/2026-12-24.jsonl',
]

export const BESIDE_A_HUB = ['notes.txt', 'accounts.json.old', 'accounts.json.a1.tmp', 'my-accounts.json', 'photos/hub.json', 'live.json.d/file', 'guests.json.old', 'guests.ended.json.old', 'my-guests.ended.json', `guests.ended.json${TEMP}`, 'my-invites.json', 'limits.json.old', 'limits.ended.json.old', 'my-limits.ended.json', 'usage/stopped.txt', 'usage/days/stopped', 'lists.lock', 'lists.lock.old', 'lists.tmp', 'lists.letters.tmp', 'lists.0b6f3c1e-7d2a-4c58-9e10-5a4b3c2d1e0f.tmp.a1.tmp', 'usage/notes.txt', 'usage/ledger.json.old', 'usage/records/letters.jsonl', 'usage/days/plan.json']

export const BESIDE_THE_LOGS = ['hub.log.old', 'hub.log.2', 'hub.log.lock.old', 'hub.log.1.lock', 'my-hub.log.next']
