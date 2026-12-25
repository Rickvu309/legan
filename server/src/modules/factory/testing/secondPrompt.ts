import { buildPrompt, type BuildPrompt } from '../prompt.ts'

const note = 'Say in NOTES.md what sum does.'

const second: BuildPrompt = {
  inputs: {
    order: { key: 'WO-1' }, n: 2, title: 'Make sum add', body: [], outOfScope: '', criteria: [{ id: 'adds', text: 'sum adds its two numbers' }],
    blueprint: { id: 'bpr-1', kind: 'blueprint', of: 'bp-1', key: 'BP-1', project: 'project-1', n: 1, title: 'Sum', body: [], criteria: [], requirements: [], mark: '', at: '', by: '', cause: 'approved' }, requirements: [],
  },
  checks: [{ name: 'Sum works', command: 'node test.mjs', online: false }], feedback: [{ attempt: 1, note, unmet: [] }], answers: [], guidance: [], questionPrefix: 'QUESTION:', list: false,
  earlier: { attempt: 1, accepted: false, summary: 'Fixed the sum.', criteria: [], verdicts: [], unpassed: [], head: 'a'.repeat(40) },
}

if (import.meta.main) process.stdout.write(JSON.stringify({ note, prompt: await buildPrompt(second, async () => '') }))
