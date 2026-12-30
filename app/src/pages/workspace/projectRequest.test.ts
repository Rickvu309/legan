import assert from 'node:assert/strict'
import test from 'node:test'
import { requestProject } from './projectRequest.ts'

const project = {
  name: 'Khởi động', team: 'team-a', sources: ['doc-a'],
  details: {
    Summary: 'Bàn giao', Description: 'Một\nHai', Team: 'Design', Initiative: 'Growth',
    Status: 'In Progress', Priority: 'High', Lead: 'An', Members: 'An, Bình',
    Start: '2026-03-01', Target: '2026-04-01', Labels: 'Mobile', Color: 'Teal', Sources: 'Plan',
  },
  milestones: [{ name: 'Sketch', date: '2026-03-02' }, { name: 'Review', date: '' }],
}

test('Create with Legan asks before sending the whole project and closes only when chat opens', async () => {
  const calls: unknown[] = []
  await requestProject(project, (prompt, context) => {
    calls.push(prompt, context)
    return true
  }, async question => {
    calls.push(question.title, question.tone)
    return true
  }, () => calls.push('closed'))
  assert.deepEqual(calls, [
    'Send this project to Legan?', 'neutral',
    [
      'Draft a project brief for Khởi động', 'Summary: Bàn giao', 'Description: Một\nHai', 'Team: Design',
      'Initiative: Growth', 'Status: In Progress', 'Priority: High', 'Lead: An', 'Members: An, Bình',
      'Start: 2026-03-01', 'Target: 2026-04-01', 'Labels: Mobile', 'Color: Teal', 'Sources: Plan',
      'Milestone: Sketch (2026-03-02)', 'Milestone: Review',
    ].join('\n'),
    { type: 'new-project', team: 'team-a', sources: ['doc-a'] }, 'closed',
  ])
})

test('Cancel keeps the form without sending and a chat that cannot open keeps it too', async () => {
  const close = () => assert.fail('the form closed')
  await requestProject(project, () => assert.fail('sent'), async () => false, close)
  await requestProject(project, () => undefined, async () => true, close)
  await requestProject(project, null, async () => true, close)
})

test('a project without a name still sends a milestone date typed before its name', async () => {
  let text
  await requestProject({ ...project, name: '', details: { Summary: '' }, milestones: [{ name: '', date: '2026-03-04' }] },
    prompt => { text = prompt; return true }, async () => true, () => {})
  assert.equal(text, 'Help me plan a new project\nMilestone: 2026-03-04')
})
