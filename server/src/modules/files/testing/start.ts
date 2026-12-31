import type { Platform } from '../../../platform/index.ts'
import { identity } from '../../identity/index.ts'
import { workspace } from '../../workspace/index.ts'
import { files } from '../index.ts'

export function startWith(platform: Platform) {
  const people = identity.start(platform, () => { throw new Error('identity uses no module') })
  const records = workspace.start(platform, <H extends object>() => people as unknown as H)
  const handle = files.start(platform, <H extends object>(module: { name: string }) => {
    if (module !== identity && module !== workspace) throw new Error(`files does not use ${module.name}`)
    return (module === identity ? people : records) as unknown as H
  })
  return { people, records, handle }
}
