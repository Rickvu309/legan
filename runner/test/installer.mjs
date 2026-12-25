import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const MAY_NAME_MAIN = [/^legan_main\(\) \{$/m, /^ {4}printf 'legan_main "\$@"\\n'$/m, /^ {4}case "\$script" in '#!'\*'legan_main "\$@"'\) exec bash -c "\$script" legan --uninstall ;; esac$/m]

export function withoutItsStart(script) {
  const cut = script.replace(/legan_main "\$@"\s*$/, '')
  assert.ok(!MAY_NAME_MAIN.reduce((text, known) => text.replace(known, ''), cut).includes('legan_main'), 'the installer is read here without the line that starts it')
  return cut
}

export const installer = () => readFileSync(new URL('../install/install.sh', import.meta.url), 'utf8').replace('@@NODE_CASES@@', '').replace('@@NODE_VERSION@@', '24.9.0').replace('@@RUNNER_VERSION@@', '0.2.0')
