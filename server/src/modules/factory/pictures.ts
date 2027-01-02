import { HttpError, parseId, type AccountId, type FileId, type Tx } from '../../platform/index.ts'
import type { AttemptPicture, Block, Feedback, FeedbackTheme, MaxPictureBytes, PictureFrom, PictureLeft, ReviewPicture, WorkFeedback } from '../../../../shared/index.ts'
import type { FilesHandle } from '../files/index.ts'
import { safeName, type RunFile, type RunView } from '../runs/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import { oneLine } from './customerWords.ts'
import type { AttemptInputs } from './workOrders.ts'

export const MOST_PICTURES = 20
const MOST_BYTES: MaxPictureBytes = 10_000_000
const TAKEN = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])
export const PICTURE_FOLDER = 'pictures/'

type Found = Pick<AttemptPicture, 'from' | 'key' | 'where' | 'alt' | 'width' | 'height'> & { file: string; attached?: true }

function inBody(body: readonly Block[], from: PictureFrom, key: string, where: (heading: string | null) => string): Found[] {
  let heading: string | null = null
  return body.flatMap(block => {
    if (block.type === 'h') heading = oneLine(block.text ?? '') || null
    if (block.type !== 'picture' || !block.file) return []
    return [{ from, key, where: where(heading), alt: oneLine(block.alt ?? ''), file: block.file, width: block.width, height: block.height }]
  })
}

const attachedTo = (item: Pick<Feedback, 'key' | 'files'>): Found[] =>
  (item.files ?? []).map(({ fileId }) => ({ from: 'feedback', key: item.key, where: `Sent by a customer in ${item.key}`, alt: '', file: fileId, attached: true }))

async function fromCustomers(records: Pick<WorkspaceHandle, 'list'>, tx: Tx, accountId: AccountId, order: AttemptInputs['order']): Promise<Found[]> {
  const inProject = async <T extends { project: string }>(collection: 'feedback' | 'feedbackThemes') => (await records.list(accountId, collection, { tx }))
    .flatMap(({ id, data, deleted }) => (data && !deleted && (data as unknown as T).project === order.project ? [{ ...(data as unknown as T), id }] : []))
  const linked = (item: { workOrders?: string[] | undefined }) => item.workOrders?.includes(order.id) ?? false
  const themes = (await inProject<FeedbackTheme>('feedbackThemes')).filter(linked)
  const said = (await inProject<Feedback>('feedback'))
    .filter(item => linked(item) || (themes.some(theme => theme.id === item.theme) && item.status !== 'dismissed' && !item.archivedAt))
    .toSorted((a, b) => a.receivedAt.localeCompare(b.receivedAt) || a.id.localeCompare(b.id))
  return [
    ...themes.flatMap(theme => inBody(theme.body ?? [], 'feedback', theme.key, () => `Picture in the theme ${theme.key}`)),
    ...said.flatMap(attachedTo),
  ]
}

type Reads = { records: Pick<WorkspaceHandle, 'list'>; files: Pick<FilesHandle, 'openIn' | 'metas'> }

export async function picturesOf({ records, files }: Reads, tx: Tx, reader: { workspace: AccountId; person: AccountId }, inputs: AttemptInputs, asked: readonly WorkFeedback[], blocked: PictureLeft | null): Promise<AttemptPicture[]> {
  const { order, blueprint, requirements, body } = inputs
  const named = [
    ...asked.toReversed().flatMap(({ attempt, pictures = [] }) => pictures.map((one): Found => ({ from: 'change_request', key: `attempt ${attempt}`, where: 'Picture with the change request', alt: '', file: one.fileId }))),
    ...inBody(blueprint.body, 'blueprint', blueprint.key, heading => `Design for the blueprint ${heading ?? oneLine(blueprint.title)}`),
    ...requirements.flatMap(item => inBody(item.body, 'requirement', item.key, heading => `Picture for the requirement ${heading ?? oneLine(item.title)}`)),
    ...inBody(body, 'work_order', order.key, heading => `Picture in the work order ${order.key}${heading ? `, under ${heading}` : ''}`),
    ...await fromCustomers(records, tx, reader.workspace, order),
  ]
  const found = named.filter((one, i) => named.findIndex(other => other.file === one.file) === i)
  if (!found.length) return []
  const ids = found.flatMap(one => parseId('file', one.file) ?? [])
  const open = await files.openIn(tx, reader, ids)
  const metas = await files.metas(tx, reader.workspace, ids)
  let given = 0
  return found.flatMap(({ file, attached, ...picture }): AttemptPicture[] => {
    const meta = open.has(file as FileId) ? metas.get(file as FileId) : undefined
    const isPicture = !!meta && TAKEN.has(meta.contentType)
    if (attached && !isPicture) return []
    if (!meta) return [{ ...picture, name: 'picture', left: 'missing' }]
    const left = !isPicture ? 'not_picture' : meta.size > MOST_BYTES ? 'too_large' : blocked ?? (given >= MOST_PICTURES ? 'too_many' : null)
    return [{ ...picture, fileId: file, name: left ? meta.name : `${++given}-${safeName(meta.name)}`, ...(left && { left }) }]
  })
}

export const pictureInputs = (pictures: readonly AttemptPicture[]): RunFile[] =>
  pictures.flatMap(({ fileId, name, left }) => (left || !fileId ? [] : [{ fileId: fileId as FileId, path: `${PICTURE_FOLDER}${name}` }]))

export function asTaken(pictures: readonly AttemptPicture[] | undefined, { inputs }: Pick<RunView, 'inputs'>): AttemptPicture[] | undefined {
  const sent = new Map(inputs.map(file => [String(file.fileId), file.withheld]))
  return pictures?.map(({ left, ...one }) => {
    const why = one.fileId && sent.has(one.fileId) ? sent.get(one.fileId) : left
    return { ...one, ...(why && { left: why }) }
  })
}

export async function ownPictures(files: Reads['files'], tx: Tx, reader: { workspace: AccountId; person: AccountId }, asked: readonly string[]): Promise<ReviewPicture[]> {
  if (!asked.length) return []
  const ids = asked.flatMap(id => parseId('file', id) ?? [])
  const open = await files.openIn(tx, reader, ids)
  const metas = await files.metas(tx, reader.workspace, ids)
  return asked.map(fileId => {
    const meta = open.has(fileId as FileId) ? metas.get(fileId as FileId) : undefined
    if (!meta || !TAKEN.has(meta.contentType)) throw new HttpError(422, 'picture_not_found', 'One of the pictures can’t be used. Remove it and add it again.')
    return { fileId, name: meta.name }
  })
}

const shows = (alt: string) => (alt ? `. It shows: ${alt}` : '')

export function picturesText(pictures: readonly AttemptPicture[]): string {
  const given = pictures.filter(one => !one.left).map(({ name, where, alt }) => `- ${name}: ${where}${shows(alt)}`)
  const left = pictures.filter(one => one.left).map(({ where, alt }) => `- ${where}${shows(alt)}`)
  return [given.join('\n'), left.length ? `These pictures were not given to you, so don’t guess what they show:\n${left.join('\n')}` : ''].filter(Boolean).join('\n\n')
}
