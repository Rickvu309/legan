import { cpSync, lstatSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

export function verifyAssets(folder, sha) {
  if (!folder || !/^[0-9a-f]{40}$/.test(sha) || !lstatSync(folder).isDirectory()) throw new Error('Missing release assets or target')
  for (const entry of readdirSync(folder, { recursive: true, withFileTypes: true })) {
    if (!entry.isDirectory() && !entry.isFile()) throw new Error('Unexpected link or special file in release assets')
  }
  const version = JSON.parse(readFileSync(join(folder, 'version.json'), 'utf8'))
  if (version.commit !== sha || version.dirty !== false) throw new Error('Release assets are dirty or belong to another commit')
}

export function installAssets(folder, destination, sha) {
  verifyAssets(folder, sha)
  cpSync(folder, join(destination, 'dist'), { recursive: true, force: false, errorOnExist: true })
}
