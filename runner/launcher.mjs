import { lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const ROUTE = '"$LEGAN_HOME/runner/current/cli.mjs" uninstaller'
const START = '#!/usr/bin/env bash\nexport LEGAN_HOME='

const earlier = folder => `${START}${folder}
case "\${1:-}" in
  uninstall) exec bash "$LEGAN_HOME/bin/legan-setup" --uninstall ;;
  restart) exec bash "$LEGAN_HOME/bin/legan-setup" --restart ;;
esac
exec "$LEGAN_HOME/node/bin/node" "$LEGAN_HOME/runner/current/cli.mjs" "$@"
`

export function quotedByBash(folder) {
  if (/\p{Cc}/u.test(folder)) return []
  const plain = folder.replace(/[ '"\\|&;()<>!{}*[?\]^$`,]/g, '\\$&')
  if (/^[ -~]*$/.test(folder)) return [plain]
  const bytes = folder.replace(/['\\]/g, '\\$&').replace(/[^ -~]/gu, letter => [...Buffer.from(letter)].map(byte => `\\${byte.toString(8)}`).join(''))
  return [plain, `$'${bytes}'`]
}

export async function renewLauncher({ home }, log) {
  const file = join(home, 'bin/legan')
  try {
    const found = lstatSync(file, { throwIfNoEntry: false })
    if (!found) return
    const text = found.isFile() && lstatSync(join(home, 'bin')).isDirectory() ? readFileSync(file) : null
    if (text?.includes(ROUTE)) return
    const folder = text && quotedByBash(home).find(folder => text.equals(Buffer.from(earlier(folder))))
    if (!folder) return log('bin/legan is not as Legan wrote it, so it stays as it is.')
    const { command } = await import('./uninstaller.mjs')
    const temp = `${file}.${process.pid}.tmp`
    try {
      writeFileSync(temp, `${START}${folder}\n${command}`, { mode: 0o700 })
      renameSync(temp, file)
    } finally {
      rmSync(temp, { force: true })
    }
    log('bin/legan is up to date.')
  } catch (error) {
    log(`Couldn't bring bin/legan up to date (${error.code ?? error.name}).`)
  }
}
