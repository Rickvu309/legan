import { existsSync, lstatSync, readdirSync, rmSync, rmdirSync } from 'node:fs'
import { join } from 'node:path'

const NOT_THERE = ['ENOENT', 'ENOTDIR']

export function filesIn(folder, names) {
  let entries = []
  try { entries = readdirSync(folder, { withFileTypes: true }) } catch (error) { if (!NOT_THERE.includes(error.code)) throw error }
  return entries.filter(entry => !entry.isDirectory() && names.test(entry.name)).map(({ name }) => join(folder, name))
}

export function removeFiles(folder, names) {
  for (const file of filesIn(folder, names)) rmSync(file, { force: true })
}

export function removeEmpty(folder) {
  if (existsSync(folder) && lstatSync(folder).isDirectory() && !readdirSync(folder).length) rmdirSync(folder)
}
