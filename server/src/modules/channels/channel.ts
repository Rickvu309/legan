import type { Readable } from 'node:stream'
import type { Hono } from 'hono'
import type { Block } from '../../../../shared/index.ts'
import type { AccountId, Env, FileId, InboundId, Platform, Tx } from '../../platform/index.ts'
import type { BotHandle, NewEntry } from '../bot/index.ts'
import type { FilesHandle } from '../files/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import type { AccountLookup } from './accounts.ts'
import type { Bots } from './telegram/bots.ts'

export const CHANNEL_ID: RegExp = /^[a-z][a-z0-9-]{1,30}$/

export type Descriptor = { label: string; noun: string; via: string; fromAddress?: true }

export type InboundKind = 'new' | 'reply' | 'text' | 'document' | 'step'

export type Claim<P> = {
  id: InboundId
  accountId: AccountId
  channel: string
  kind: InboundKind
  continuesItemId: string | null
  mutationId: string
  receivedAt: Date
  payload: P
  album: P[]
  claimToken: string
  attempt: number
  after?: string
}

export type Heard = { refs: string[]; repliesTo: string[] } & (
  | { kind: 'message'; text: string | null; content: Extract<NewEntry, { kind: 'message' }>['content'] }
  | { kind: 'card'; subkind: 'mail'; content: Extract<NewEntry, { kind: 'card' }>['content'] }
)

export type Origin = 'own' | 'outside'

export type Attachment = { name: string; body: Uint8Array; key: string } | { name: string; fileId: FileId }

export type Standard<A> = {
  channel: string
  from: string
  name: string | null
  text: string
  asSent?: string
  subject: string | null
  origin: Origin
  at: Date
  attachments: Attachment[]
  bare?: boolean
  thread: A
}

export type ThreadColumns = {
  chatId: number | null
  personMessageId: number | null
  emailTo: string | null
  emailSubject: string | null
  emailLastMessageId: string | null
  emailReferences: string[]
}

export type OutboundColumns = { botId?: number; chatId?: number; telegramMessageId?: number; emailMessageId?: string }

export type Thread<A> = { accountId: AccountId; workItemId: string | null; channel: string; address: A; workspace?: AccountId | null | undefined }

export type Drawn = { quoted: string[]; blocks: Block[] }

export type Outgoing = { text: string; titled?: readonly string[]; files: Array<{ fileId: FileId; name: string }>; onlyWith?: { fileId: FileId; text: string }; drawn?: Drawn; asks?: true; askingAbout?: string; notice?: { subject: string; stop: { url: string; label: string } }; buttons?: () => Promise<Array<{ label: string; data: string }>>; open?: string; closed?: true; isClosed?: () => Promise<boolean> }

export type SendResult = 'sent' | 'skipped' | 'refused' | 'unknown' | 'deleted' | 'cut'

export type SendKit = {
  intent<P>(said: string, part: string, thread: Thread<unknown>, payload: P): Promise<{ status: 'new' | 'sending' | 'sent' | 'deleted'; payload: P }>
  again<P extends { closed?: true }>(accountId: AccountId, key: string, now: P, revise?: (before: P, createdAt: Date, refused: boolean) => P | null): Promise<{ status: 'sending' | 'sent' | 'deleted' | 'unknown'; payload: P }>
  refused(key: string): Promise<boolean>
  wasClosed(key: string): Promise<boolean>
  onlyArrived(accountId: AccountId, key: string): Promise<void>
  sent(key: string, mail?: { text: string; subject: string }): Promise<void>
  fitFiles(accountId: AccountId, files: Outgoing['files'], budget: number, single: boolean): Promise<{ fit: Outgoing['files']; left: string[] }>
  textWith(outgoing: Outgoing, fit: Outgoing['files']): string
  tooLarge(names: string[]): string
  bytesOf(stream: Readable): Promise<Uint8Array>
  recordSent(accountId: AccountId, sent: { key?: string; channel: string; workItemId: string | null } & OutboundColumns): Promise<void>
  replyAddress(accountId: AccountId, workItemId: string | null): Promise<string>
}

export type ChannelDeps = {
  id: string
  platform: Platform
  lookup: AccountLookup
  bots: Bots
  conversation: BotHandle
  stored: FilesHandle
  records: WorkspaceHandle
  kit: SendKit
  newestInChat(accountId: AccountId, channel: string, chatId: number | null, tx?: Tx): Promise<NewestItem | null>
}

export type NewestItem = { id: string; working: boolean; asked: boolean }

export type Placement = { continues: string | null; instead: string | null; beside?: 'work' | 'words' | 'question' }

export const NEW_REQUEST: Placement = { continues: null, instead: null }

export function placeByNewest(newest: NewestItem | null, answers: boolean): Placement {
  if (newest?.working || (answers && newest?.asked)) return { continues: newest.id, instead: null }
  return { continues: null, instead: newest?.id ?? null }
}

export type Adapter<P, A> = {
  read(claim: Claim<P>): Promise<{ message: Standard<A>; notes: string[] }>
  continues(claim: Claim<P>, message: Standard<A>, tx?: Tx): Promise<Placement>
  columns(address: A): ThreadColumns
  address(columns: ThreadColumns): A
  send(key: string, thread: Thread<A>, outgoing: Outgoing): Promise<SendResult>
  about(payload: P): string | null
  ownWords(payload: P): string
  tell(to: { accountId: AccountId; payload: P; key: string }, text: string): Promise<void>
  told(payload: P, text: string): Heard
  followsItem(columns: ThreadColumns): boolean
  confirmsEveryMessage: boolean
  chats: boolean
  filesChosenInLegan?: boolean
  repliesByMessage: boolean
  noticeAddress(accountId: AccountId): Promise<A | null>
  chatAddress(accountId: AccountId, replyTo: readonly string[]): Promise<A | null>
  typing(accountId: AccountId): Promise<void>
  showChoice(accountId: AccountId, asked: { refs: string[]; text: string; choice: string | null } & Pick<Outgoing, 'buttons' | 'open'>): Promise<void>
  repeats: 'always' | 'files'
  answers?(mail: { accountId: AccountId; inboundId: string; keys: readonly string[]; text: string }): Promise<number>
  heard(payload: P): Heard | null
  said(address: A, outgoing: Outgoing): Heard
  saidBefore(payloads: unknown[]): Heard | null
  routes(app: Hono<Env>): void
}

export type ChannelDefinition<P, A> = { descriptor: Descriptor; adapter(deps: ChannelDeps): Adapter<P, A> }

export type AnyChannel = ChannelDefinition<unknown, unknown>

export type Registry = Readonly<Record<string, AnyChannel>>

export const defineChannel = <P, A>(definition: ChannelDefinition<P, A>): AnyChannel => definition as unknown as AnyChannel

export const NO_THREAD: ThreadColumns = { chatId: null, personMessageId: null, emailTo: null, emailSubject: null, emailLastMessageId: null, emailReferences: [] }

export type Started = { descriptor: Descriptor; adapter: Adapter<unknown, unknown> }

export type Channels = { of(id: string): Started; all(): Array<[string, Started]> }

export function startChannels(registry: Registry, deps: Omit<ChannelDeps, 'id'>): Channels {
  const started = new Map<string, Started>()
  for (const [id, definition] of Object.entries(registry)) {
    if (!CHANNEL_ID.test(id)) throw new Error(`The channel id ${id} is not a lower-case slug.`)
    started.set(id, { descriptor: definition.descriptor, adapter: definition.adapter({ ...deps, id }) })
  }
  return {
    of(id) {
      const found = started.get(id)
      if (!found) throw new Error(`No channel ${id} is registered in server/src/modules/channels/registry.ts.`)
      return found
    },
    all: () => [...started],
  }
}
