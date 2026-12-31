import assert from 'node:assert/strict'
import { test } from 'node:test'
import JSZip from 'jszip'
import { invitedWorkspace } from './testing/invited.ts'

const place = await invitedWorkspace()
const { owner, member } = place
Object.assign(member.headers, place.named(member))

const paragraph = (text: string) => ({ id: 'words', type: 'p', text })
const written = (title: string, visibility: string, body: object[]) => ({ owner: member.accountId, title, body, visibility })
const download = async (id: string, format = ''): Promise<Response> => place.app.request(`/api/documents/${id}/export${format}`, { headers: owner.headers })
const wordsIn = async (answer: Response): Promise<string> => {
  assert.equal(answer.status, 200, await answer.clone().text())
  return (await (await JSZip.loadAsync(await answer.arrayBuffer())).file('word/document.xml')?.async('string')) ?? ''
}

await owner.put('teams', 'all', { name: 'Everyone', access: 'open', members: [owner.accountId] })
await member.put('teams', 'closed', { name: 'Closed team', access: 'private', members: [member.accountId] })
await member.put('documents', 'restricted', written('Falmouth', 'Restricted', [paragraph('Falmouth words')]))
await member.put('issues', 'STU-1', { title: 'Penzance', status: 'todo', team: 'closed', project: null, priority: 'none', assignee: null, creator: null, labels: [] })
await member.put('issues', 'STU-2', { title: 'Truro', status: 'todo', team: 'all', project: null, priority: 'none', assignee: null, creator: null, labels: [] })

test('a download answers for a document closed to its reader as for one that does not exist', async () => {
  for (const format of ['', '?format=pdf']) {
    const [closed, missing] = [await download('restricted', format), await download('nowhere', format)]
    assert.deepEqual([closed.status, missing.status], [404, 404])
    assert.deepEqual([await closed.text(), closed.headers.get('content-disposition')], [await missing.text(), null])
  }
})

test('a download opens and closes with the access to its document', async () => {
  await member.put('documents', 'changing', written('Bodmin', 'Workspace', [paragraph('Bodmin words')]))
  assert.match(await wordsIn(await download('changing')), /Bodmin words/)
  await member.patch('documents', 'changing', { visibility: 'Restricted' })
  assert.equal((await download('changing')).status, 404)
  await member.patch('documents', 'changing', { visibility: 'Workspace' })
  assert.match(await wordsIn(await download('changing')), /Bodmin words/)
})

test('a download names only the linked records that its reader can open', async () => {
  await member.put('documents', 'links', written('Links', 'Workspace', [
    { id: 'one', type: 'issue', ref: 'STU-1' },
    { id: 'two', type: 'issue', ref: 'STU-2' },
    { id: 'three', type: 'doc', ref: 'restricted' },
  ]))
  const words = await wordsIn(await download('links'))
  assert.match(words, /STU-2 Truro/)
  assert.match(words, /STU-1/)
  assert.doesNotMatch(words, /Penzance|Falmouth/)
})

test('a download names the project of its document only while its reader can open the project', async () => {
  await member.put('projects', 'hidden', { name: 'Lizard Point', team: 'closed', members: [member.accountId] })
  await member.put('documents', 'placed', { ...written('Placed', 'Restricted', [paragraph('Placed words')]), project: 'hidden', access: [{ person: member.accountId, role: 'Owner' }, { person: owner.accountId, role: 'Can view' }] })
  const files = await JSZip.loadAsync(await (await download('placed')).arrayBuffer())
  const parts = await Promise.all(Object.values(files.files).map(part => part.async('string')))
  assert.match(parts.join(' '), /Placed words/)
  assert.doesNotMatch(parts.join(' '), /Lizard Point/)
})

test('an invited person downloads their own document only while workspace exports are enabled', async () => {
  const get = (id: string, who = member) => place.app.request('/api/documents/' + id + '/export', { headers: { ...who.headers, ...place.named(who) } })
  assert.match(await wordsIn(await get('restricted')), /Falmouth words/)
  await owner.put('documents', 'public', { owner: owner.accountId, visibility: 'Workspace', title: 'For all', body: [paragraph('Shared words'), { id: 'ref', type: 'doc', ref: 'restricted' }] })
  assert.match(await wordsIn(await get('public')), /Falmouth/)
  assert.doesNotMatch(await wordsIn(await get('public', place.admin)), /Falmouth/)
  await owner.put('storeValues', 'settings', { value: { features: { documents: { export: false } } } })
  for (const who of [member, place.admin]) {
    const refused = await get('public', who)
    assert.equal(refused.status, 403)
    assert.equal((await refused.json() as { error: { code: string } }).error.code, 'export_off')
  }
  assert.equal((await get('restricted', place.admin)).status, 404)
  assert.equal((await get('public', place.stranger)).status, 404)
  assert.equal((await get('public', place.guest)).status, 404)
  assert.match(await wordsIn(await get('public', owner)), /Shared words/)
  await owner.patch('storeValues', 'settings', { value: { features: { documents: { export: true } } } })
  assert.equal((await get('public')).status, 200)
})

test('a closed project with the same id as a document does not hide the document', async () => {
  await member.put('projects', 'both', { name: 'Closed', team: 'closed', members: [member.accountId] })
  await member.put('documents', 'both', written('Open', 'Workspace', [paragraph('Open words')]))
  assert.match(await wordsIn(await download('both')), /Open words/)
})

test('a document closed while preparing the download is withheld', async t => {
  await member.put('documents', 'preparing', { ...written('Preparing', 'Workspace', [paragraph('Private words')]), template: 'agenda' })
  const { records } = place
  const { get } = records
  let changed = false
  t.mock.method(records, 'get', async (...args: Parameters<typeof get>) => {
    if (!changed && args[1] === 'documentTemplates') {
      changed = true
      await member.patch('documents', 'preparing', { visibility: 'Restricted' })
    }
    return get(...args)
  })
  const result = await download('preparing')
  assert.ok(changed)
  assert.equal(result.status, 404)
})
