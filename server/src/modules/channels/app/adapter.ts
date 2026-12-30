import type { FileId } from '../../../platform/index.ts'
import { defineChannel, NEW_REQUEST, NO_THREAD, type Descriptor, type Heard, type Origin } from '../channel.ts'
import { titleFrom } from '../text.ts'

export const APP: Descriptor = { label: 'Legan', noun: 'a message to Legan', via: 'in Legan' }

export type AppPayload = { id: string; text: string; files: Array<{ fileId: FileId; name: string }> }

export const appHeard = ({ id, text = '', files = [] }: Partial<AppPayload>): Heard => ({ kind: 'message', text: text || null, content: { files, ...(id && { sent: id }) }, refs: [], repliesTo: [] })

export const appOrigin = ({ files }: Pick<AppPayload, 'files'>): Origin => (files.length ? 'outside' : 'own')

export const app = defineChannel<AppPayload, null>({
  descriptor: APP,
  adapter: ({ id }) => ({
    confirmsEveryMessage: false,
    chats: true,
    filesChosenInLegan: true,
    repliesByMessage: false,
    repeats: 'files',
    followsItem: () => false,
    noticeAddress: async () => null,
    chatAddress: async () => null,
    typing: async () => {},
    showChoice: async () => {},
    heard: appHeard,
    said: (_address, { text, files }) => ({ kind: 'message', text, content: { files }, refs: [], repliesTo: [] }),
    saidBefore: () => null,
    async read({ payload, album, receivedAt }) {
      const parts: Array<Partial<AppPayload>> = [payload, ...album]
      const files = parts.flatMap(part => part.files ?? [])
      return {
        notes: [],
        message: {
          channel: id, from: 'app', name: null, text: parts.flatMap(part => part.text || []).join('\n\n'), subject: null, origin: appOrigin({ files }), at: receivedAt, thread: null,
          attachments: files,
        },
      }
    },
    continues: async () => NEW_REQUEST,
    columns: () => NO_THREAD,
    address: () => null,
    about: payload => titleFrom(null, payload.text || (payload.files[0]?.name ?? ''), '') || null,
    ownWords: payload => payload.text ?? '',
    told: (_payload, text) => ({ kind: 'message', text, content: { files: [] }, refs: [], repliesTo: [] }),
    tell: async () => {},
    send: async () => 'sent',
    routes: () => {},
  }),
})
