import { randomBytes } from 'node:crypto'
import type { AccountId, Platform, Tx } from '../../platform/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import type { Choice } from './entries.ts'
import { isClosedNow } from './hidden.ts'
import { hashOf } from './pages.ts'
import { QUESTION_CLOSED, QUESTION_EXPIRED } from './words.ts'

const CHOSEN_TOPIC = 'bot.chosen'
const MOST_WAITS = 5

export const SAID = {
  taken: 'All right.',
  closed: QUESTION_CLOSED,
  expired: QUESTION_EXPIRED,
  early: 'Not ready yet. Wait a moment, then press again.',
  gone: 'This button no longer works.',
}

export type Button = { label: string; data: string }

export type Question = { id: string; channel: string; reason: string; turn: string }

export type Decided = 'taken' | 'closed' | 'expired'

export type Decide = (tx: Tx, accountId: AccountId, question: Question, given: string) => Promise<Decided>

export type ShowChoice = (asked: { accountId: AccountId; channel: string; refs: string[]; text: string; choice: string | null; buttons?: () => Promise<Button[]>; open?: string | null }) => Promise<void>

export type Buttons = {
  add(accountId: AccountId, key: string): Promise<Button[]>
  press(accountId: AccountId, pressed: { data: string; channel: string; ref: string }, decide: Decide, act: Act): Promise<string>
  settle(tx: Tx, accountId: AccountId, entryId: string, given: string | null): Promise<void>
  link(accountId: AccountId, entryId: string): Promise<string>
  linked(token: string, since: Date): Promise<{ accountId: AccountId; entryId: string } | null>
}

type Offers = { retry?: string; less?: string; undo?: true }

export type Step = 'again' | 'less' | 'undo'

export type Act = (accountId: AccountId, entryId: string, step: Step) => Promise<string>

type Pressed = Question & { lost: boolean; kind: 'question' | 'notice' | 'message'; answers: Choice[] | null; offers: Offers; refs: string[] }

const STEPS: ReadonlyArray<{ step: Step; label: string; isOn(kind: Pressed['kind'], offers: Offers): boolean }> = [
  { step: 'again', label: 'Try again', isOn: (kind, { retry }) => kind === 'notice' && retry !== undefined },
  { step: 'less', label: 'Less of this', isOn: (kind, { less }) => kind === 'notice' && less === undefined },
  { step: 'undo', label: 'Not this', isOn: (kind, { undo }) => kind === 'message' && undo === true },
]

const linkHash = (token: string): string => hashOf(`link.${token}`)

export function createButtons({ db, clock, outbox }: Pick<Platform, 'db' | 'clock' | 'outbox'>, records: Pick<WorkspaceHandle, 'closedRefs'>, show: () => ShowChoice | null): Buttons {
  const settle: Buttons['settle'] = (tx, accountId, entryId, given) => outbox.add(tx, CHOSEN_TOPIC, `${entryId}:${clock.now().getTime()}`, { accountId, entryId, given })

  outbox.on<{ accountId: AccountId; entryId: string; given: string | null }>(CHOSEN_TOPIC, async ({ payload: { accountId, entryId, given }, attempt }) => {
    const { rows } = await db.query<{ channel: string; refs: string[]; text: string; held: boolean; at: Date; ids: string[]; choice: string | null }>(
      `select e.channel, e.refs, e.text, e.held_back is not null as held, e.at, array_remove(array(select jsonb_array_elements_text(coalesce(e.content->'items', '[]'))) || e.item_id, null) as ids, (select a->>'label' from jsonb_array_elements(e.content->'answers') a where a->>'id' = $3) as choice
       from bot_buttons b join bot_entries e on e.id = b.entry_id where b.entry_id = $2 and b.account_id = $1`,
      [accountId, entryId, given],
    )
    const asked = rows[0]
    if (!asked || asked.held) return
    if (!asked.refs.length) {
      if (attempt < MOST_WAITS) throw new Error('The question has no message yet.')
      return
    }
    const choice = (await isClosedNow(records, accountId, [asked])) ? null : asked.choice
    await show()?.({ accountId, channel: asked.channel, refs: asked.refs, text: asked.text, choice })
  })

  return {
    async add(accountId, key) {
      const token = randomBytes(16).toString('base64url')
      const { rows } = await db.query<Pick<Pressed, 'kind' | 'answers' | 'offers'>>(
        `with asked as (select id, account_id, channel, kind, content->'answers' as answers, content as offers from bot_entries
             where account_id = $1 and key = $2 and (kind = 'notice' or kind = 'message' and content ? 'undo' or kind = 'question' and answered_at is null and jsonb_typeof(content->'answers') = 'array')),
           made as (insert into bot_buttons (entry_id, account_id, channel, token_hashes) select id, account_id, channel, array[$3] from asked
             on conflict (entry_id) do update set token_hashes = bot_buttons.token_hashes || excluded.token_hashes)
         select kind, answers, offers from asked`,
        [accountId, key, hashOf(token)],
      )
      const asked = rows[0]
      if (asked && asked.kind !== 'question') return STEPS.flatMap(({ label, isOn }, n) => (isOn(asked.kind, asked.offers) ? [{ label, data: `${token}.${n}` }] : []))
      return (asked?.answers ?? []).map(({ label }, n) => ({ label, data: `${token}.${n}` }))
    },

    async press(accountId, { data, channel, ref }, decide, act) {
      const [, token, n] = /^([\w-]{22})\.(\d)$/.exec(data) ?? []
      if (!token) return SAID.gone
      const done = await db.tx(async tx => {
        const { rows } = await tx.query<Pressed>(
          `select e.id, e.kind, e.channel, e.reason, split_part(e.key, ':', 2) as turn, e.content->'answers' as answers, e.content as offers, e.refs, e.held_back is not null as lost
           from bot_buttons b join bot_entries e on e.id = b.entry_id where b.token_hashes @> array[$1] and b.account_id = $2 and b.channel = $3`,
          [hashOf(token), accountId, channel],
        )
        const asked = rows[0]
        const step = asked && asked.kind !== 'question' ? STEPS[Number(n)]?.step : undefined
        const choice = asked?.answers?.[Number(n)]
        if (!asked || !(step || choice)) return SAID.gone
        if (!asked.refs.length) return asked.lost ? SAID.gone : SAID.early
        if (!asked.refs.includes(ref)) return SAID.gone
        if (choice) return SAID[await decide(tx, accountId, asked, choice.id)]
        return step ? { entryId: asked.id, step } : SAID.gone
      })
      return typeof done === 'string' ? done : act(accountId, done.entryId, done.step)
    },

    settle,

    async link(accountId, entryId) {
      const token = randomBytes(16).toString('base64url')
      await db.query(
        `insert into bot_buttons (entry_id, account_id, channel, token_hashes) select id, account_id, channel, array[$3] from bot_entries where account_id = $1 and id = $2
         on conflict (entry_id) do update set token_hashes = bot_buttons.token_hashes || excluded.token_hashes`,
        [accountId, entryId, linkHash(token)],
      )
      return token
    },

    async linked(token, since) {
      const { rows } = await db.query<{ accountId: AccountId; entryId: string }>(
        `select b.account_id as "accountId", b.entry_id as "entryId" from bot_buttons b join bot_entries e on e.id = b.entry_id where b.token_hashes @> array[$1] and e.kind = 'notice' and e.at > $2`,
        [linkHash(token), since],
      )
      return rows[0] ?? null
    },
  }
}
