import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export const summary = 'every bun command names its folder after run, so an older bun runs the script too'
export const fix = 'write bun run --cwd <folder> <script>. With --cwd before run, bun 1.4 prints its help, runs nothing and exits 0, so a check or a deploy that did not happen looks like a pass.'

const EARLY = /\bbun(?:['"`],\s*\[\s*['"`]|\s+)(?:-[\w-]+(?:['"`],\s*['"`]|\s+))*--cwd\b/

export function check({ root }) {
  const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8', maxBuffer: 2 ** 26 }).split('\0')
  return files.filter(file => /\.(?:[cm]?[jt]sx?|json|ya?ml|mdx?|sh|ps1|toml)$|(?:^|\/)Dockerfile$/.test(file) && existsSync(join(root, file))).flatMap(file => {
    const text = readFileSync(join(root, file), 'utf8')
    if (!text.includes('--cwd')) return []
    return text.split('\n').flatMap((line, i) => EARLY.test(line) ? [`${file}:${i + 1} puts --cwd before run.`] : [])
  })
}
