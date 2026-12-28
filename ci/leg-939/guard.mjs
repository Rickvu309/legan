import { appendFileSync, existsSync, readFileSync, realpathSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'

const [folder, log, way, setup] = process.argv.slice(2)
const root = realpathSync.native(folder)
const input = JSON.parse(readFileSync(0, 'utf8'))
const tool = input.tool_name ?? input.toolName
const given = input.tool_input ?? input.toolInput ?? {}
const PATHS = { read_file: 'target_file', list_dir: 'target_directory', grep: 'path', write: 'file_path', search_replace: 'file_path' }
const landing = path => existsSync(path) ? realpathSync.native(path) : dirname(path) === path ? path : join(landing(dirname(path)), basename(path))
function inside(path) {
  if (typeof path !== 'string') return false
  const way = relative(root, landing(resolve(root, path)))
  return way !== '..' && !/^\.\.[\\/]/.test(way) && !isAbsolute(way)
}

async function answer() {
  if (['run_terminal_command', 'monitor'].includes(tool) && way === 'client') return { decision: 'allow' }
  if (tool === 'run_terminal_command' && way === 'rewrite') {
    const { contained } = await import('../../runner/sandbox.mjs')
    const { ...place } = JSON.parse(setup)
    const start = contained(given.command, place)
    const quoted = text => `'${text.replaceAll("'", String.raw`'\''`)}'`
    const env = Object.entries(start.env).map(([name, value]) => quoted(`${name}=${value}`))
    return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', updatedInput: { ...given, command: ['exec /usr/bin/env -i', ...env, ...[start.file, ...start.args].map(quoted)].join(' ') } } }
  }
  const key = PATHS[tool]
  const fine = key && (given[key] === undefined ? tool === 'grep' || tool === 'list_dir' : inside(given[key])) && given.glob === undefined
  return fine ? { decision: 'allow' } : { decision: 'deny', reason: 'This run works only inside its own folder.' }
}

const said = await answer()
appendFileSync(log, `${JSON.stringify({ tool, id: input.tool_use_id, given, folder: input.cwd, said: said.decision ?? 'rewrite' })}\n`)
console.log(JSON.stringify(said))
