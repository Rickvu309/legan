import test from 'node:test'
import assert from 'node:assert/strict'
import { initialPage, pageLink } from '../src/pages/pageLink.js'

const workflow = 'https://legan.app/iframe?id=pages-workflows--plan-issue&viewMode=story#/issue/MKT-1'

test('a shared page opens the intended record without running a workflow', () => {
  for (const [path, id] of [
    ['/issue/MKT-93', 'issue'], ['/team/fin', 'team-overview'], ['/document/q1-brief', 'document-detail'],
    ['/team/cl/projects', 'projects'], ['/team/cl/documents', 'documents'], ['/team/mkt/issues?tab=active', 'marketing-issues'],
    ['/team/mkt/issues?view=board', 'marketing-board'], ['/project/q1-launch?tab=issues', 'project-issues'],
    ['/workspace?tab=documents', 'workspace-home'], ['/library', 'library'], ['/inbox/n1', 'inbox-issue'],
    ['/workbench', 'work'], ['/search?q=launch', 'search-results'], ['/settings/audit?q=MKT-1', 'settings'],
    ['/settings/labels', 'settings-labels'], ['/automation/weekly-launch-digest', 'automation-detail'],
    ['/documents', 'documents'], ['/documents/recently-deleted', 'documents'], ['/project/q1-launch', 'project-detail'], ['/initiative/q1-growth', 'initiative-detail'],
    ['/review/MKT-1?view=recipients', 'review-detail'], ['/person/mv', 'member-profile'],
    ['/view/due-this-week', 'saved-view'], ['/agent', 'agent-profile'], ['/workbench/run-q1-check', 'work-session'],
  ]) {
    const url = new URL(pageLink(path, workflow))
    assert.equal(url.searchParams.get('id'), 'pages--' + id)
    assert.equal(initialPage('/ignored', url), path)
  }
})

test('switching stories cannot leak a previous hash into the next example', () => {
  assert.equal(initialPage('/issues', workflow), '/issues')
  assert.equal(initialPage('/issue/MKT-1', 'https://legan.app/iframe?id=pages--issue&viewMode=story#/issue/MKT-93'), '/issue/MKT-1')
  assert.equal(initialPage('/issue/MKT-1', 'https://legan.app/iframe?id=pages--issue&embed=true#/issue/MKT-93'), '/issue/MKT-1')
  assert.equal(initialPage('/documents', 'https://legan.app/iframe?id=pages--documents&embed=true&shared=1#/issue/MKT-93'), '/documents')
})

test('offline and local app links preserve their application URL', () => {
  assert.equal(pageLink('/team/mkt', 'file:///Legan.html#/issues'), 'file:///Legan.html#/team/mkt')
  assert.equal(pageLink('/team/mkt', 'http://localhost:5173/?in#/issues'), 'http://localhost:5173/?in#/team/mkt')
})
