import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const title = 'Legan Design'
const TITLE = /<title>[^<]*<\/title>/g

export const descriptionTag = '<meta name="description" content="The parts, colors and type that Legan\'s apps are built from.">'

export function publishedVersion(cwd = import.meta.dirname) {
  const git = (...args) => spawnSync('git', args, { cwd, encoding: 'utf8' })
  const head = git('rev-parse', 'HEAD')
  return {
    commit: head.status === 0 ? head.stdout.trim() : null,
    dirty: git('status', '--porcelain', '--untracked-files=no').stdout?.trim() !== '',
  }
}

function setTitle(file) {
  const html = readFileSync(file, 'utf8')
  const found = html.match(TITLE)?.length ?? 0
  if (found !== 1) throw new Error(`Storybook should write one title into ${file}, and it wrote ${found}`)
  writeFileSync(file, html.replace(TITLE, `<title>${title}</title>`))
}

export function storybookIdentity() {
  return {
    name: 'legan-storybook-identity',
    apply: 'build',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify(publishedVersion()) + '\n' })
    },
    writeBundle({ dir }) {
      for (const page of ['index.html', 'iframe.html']) setTitle(join(dir, page))
    },
  }
}
