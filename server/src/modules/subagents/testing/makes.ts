import assert from 'node:assert/strict'
import type { RunSpec } from '../../machines/index.ts'
import type { Bench } from './bench.ts'

export async function makes(s: Pick<Bench, 'app'> & { desk?: { token: string } }, spec: RunSpec, path: string, text = 'Text', { token, isDraft = false }: { token?: string; isDraft?: boolean } = {}): Promise<string> {
  const form = new FormData()
  form.set('leaseToken', spec.leaseToken)
  form.set('path', path)
  if (isDraft) form.set('draft', '1')
  form.set('file', new Blob([text]), path)
  const answer = await s.app.request(`/api/runner/runs/${spec.id}/artifacts`, { method: 'POST', headers: { authorization: `Bearer ${token ?? s.desk!.token}` }, body: form })
  assert.equal(answer.status, 200)
  return (await answer.json() as { fileId: string }).fileId
}
