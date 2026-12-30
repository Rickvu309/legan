import assert from 'node:assert/strict'
import type { RunSpec } from '../../machines/index.ts'
import type { Bench } from './bench.ts'

export async function makes(s: Bench, spec: RunSpec, path: string, text = 'Text'): Promise<string> {
  const form = new FormData()
  form.set('leaseToken', spec.leaseToken)
  form.set('path', path)
  form.set('file', new Blob([text]), path)
  const answer = await s.app.request(`/api/runner/runs/${spec.id}/artifacts`, { method: 'POST', headers: { authorization: `Bearer ${s.desk.token}` }, body: form })
  assert.equal(answer.status, 200)
  return (await answer.json() as { fileId: string }).fileId
}
