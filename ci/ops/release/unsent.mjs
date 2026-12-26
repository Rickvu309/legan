import { execFileSync } from 'node:child_process'
import { HISTORY } from '../../../site/scripts/carry.mjs'
import { knowsCommit } from './address.mjs'
import { has } from './sign-in.mjs'

export const FORM = 'app/src/lib/remote/storedForm.json'
const STORED = 'app/src/lib/remote/stored.ts'
export const BEFORE_FORM = {
  format: ['1'],
  stores: ['one', 'changes', 'documents'],
  wrapper: ['over', 'format', 'changes'],
  drafts: ['issueDrafts', 'composerDrafts'],
  ops: ['put', 'patch'],
  fields: ['id', 'turn', 'at', 'op', 'collection', 'record', 'data', 'from', 'own', 'ask', 'rev', 'follow', 'gone', 'said'],
  asks: ['changed', 'taken', 'gone', 'refused', 'old'],
  what: ['comment', 'edit'],
  why: ['long', 'deleted', 'other'],
  document: ['requestId', 'baseRev', 'content', 'base', 'conflict', 'at'],
  content: ['body', 'slides', 'title'],
}

const git = (root, ...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })

const hasForm = (root, commit) => has(root, commit, '', FORM)
const keepsUnread = (root, commit) => hasForm(root, commit) || has(root, commit, 'asideOf', STORED)
const keepsWords = (root, commit) => hasForm(root, commit) || has(root, commit, 'deletedComments', STORED)

function writesNewer(root, commit) {
  if (!hasForm(root, commit)) return false
  try {
    const form = JSON.parse(git(root, 'show', `${commit}:${FORM}`))
    return Object.entries(form).some(([kind, names]) => names.some(name => !BEFORE_FORM[kind]?.includes(name)))
  } catch {
    return true
  }
}

function everLive(root, { commit, history }) {
  const all = [commit, ...(history ?? [])]
  const known = all.filter(one => knowsCommit(root, one))
  const strange = (history ?? []).find(one => !knowsCommit(root, one))
  const gap = !knowsCommit(root, commit)
    ? `the live site's commit is ${commit ? `${commit.slice(0, 12)}, which this checkout does not know` : 'unknown'}`
    : strange
    ? `/version.json lists ${strange.slice(0, 12)}, which this checkout does not know`
    : (history?.length ?? 0) < HISTORY
    ? `/version.json lists ${history?.length ?? 0} earlier releases, so older ones may be missing`
    : null
  return { known, gap }
}

export function unsentLoss({ root, target, site, newest }) {
  const { known, gap } = everLive(root, site)
  const at = target.slice(0, 7)
  let loss = null
  if (!keepsUnread(root, target)) {
    const was = known.find(commit => writesNewer(root, commit))
    const may = was || !gap ? null : git(root, 'log', '--format=%H', newest, '--', FORM).split('\n').filter(Boolean).find(commit => writesNewer(root, commit))
    const what = commit => `the drafts, waiting changes and document text in the newer form that ${commit.slice(0, 7)} writes`
    const why = `the app at ${at} deletes unsent text it cannot read`
    if (was) loss = `people would lose unsent text on their device: ${what(was)}. That version was live, and ${why}`
    else if (may) loss = `people may lose unsent text on their device: ${what(may)}. Whether that version was live is unknown, because ${gap}, and ${why}`
  }
  const comes = !keepsWords(root, target) && [...known, ...(gap ? [newest] : [])].some(commit => keepsWords(root, commit))
  const note = comes
    ? `at ${at}, a comment deleted without a connection can come back. A comment or an edit that couldn't be saved shows there without its words, and "Dismiss" there deletes them. Until then they stay on the device, unless the browser's storage is full: then a change made there can push them out.`
    : null
  return { loss, note }
}
