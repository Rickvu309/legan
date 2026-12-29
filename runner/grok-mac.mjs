import { lstatSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, relative } from 'node:path'

const present = path => lstatSync(path, { throwIfNoEntry: false })
const managed = name => name.toLowerCase() === 'ai.x.grok.plist'

export function macCompanySettings(root = '/') {
  try {
    if (present(join(root, 'etc/grok')) || present(join(root, 'Library/Application Support/ClaudeCode/managed-settings.json'))) return true
    const folder = join(root, 'Library/Managed Preferences')
    const info = present(folder)
    if (!info) return false
    if (!info.isDirectory()) return true
    return readdirSync(folder, { withFileTypes: true }).some(entry =>
      managed(entry.name) || entry.isSymbolicLink() || (entry.isDirectory() && readdirSync(join(folder, entry.name)).some(managed)))
  } catch { return true }
}

function knownHome(root, person) {
  try {
    const home = realpathSync.native(person)
    const path = relative(realpathSync.native(root), home)
    return /^(?:Users|Volumes\/[^/]+)\/.+/.test(path) && statSync(home).isDirectory()
  } catch { return false }
}

export function macCompanyProblem(root = '/') {
  if (!macCompanySettings(root)) return null
  return { error: 'Legan can’t rule out company settings for Grok Build on this Mac. Choose another agent, or ask whoever looks after this Mac.', reason: 'sandbox_unavailable' }
}

export function macGrokProblem({ root = '/', person = homedir() } = {}) {
  const company = macCompanyProblem(root)
  if (company) return company
  if (!knownHome(root, person)) return { error: 'Legan can’t keep your home folder closed to Grok Build on this Mac. Choose another agent on this computer.', reason: 'computer_folder' }
  return null
}
