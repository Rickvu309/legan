import { once } from 'node:events'
import { connect, createServer, type AddressInfo, type Socket } from 'node:net'
import type { TestContext } from 'node:test'
import pg from 'pg'
import type { TestPlatform } from './index.ts'

type Link = { near: Socket; silent: boolean; kept: Buffer[]; asked: number; silentAfter: string | null }

export async function proxied(t: TestContext, platform: Pick<TestPlatform, 'config'>): Promise<{ links: Link[]; url: string }> {
  const target = new pg.Client({ connectionString: platform.config.databaseUrl.reveal() })
  const links: Link[] = []
  const proxy = createServer(near => {
    const far = target.host.startsWith('/') ? connect(`${target.host}/.s.PGSQL.${target.port}`) : connect(target.port, target.host)
    const link: Link = { near, silent: false, kept: [], asked: 0, silentAfter: null }
    links.push(link)
    near.on('data', chunk => {
      if (chunk.includes('listen platform_test_wake')) link.asked++
      if (link.silentAfter && chunk.includes(link.silentAfter)) link.silent = true
      far.write(chunk)
    })
    far.on('data', chunk => {
      if (link.silent) link.kept.push(chunk)
      else near.write(chunk)
    })
    for (const [from, to] of [[near, far], [far, near]] as const) {
      from.on('error', () => {})
      from.on('close', () => to.destroy())
    }
  })
  proxy.listen(0, '127.0.0.1')
  await once(proxy, 'listening')
  t.after(() => proxy.close())
  const { port } = proxy.address() as AddressInfo
  return { links, url: `postgres://${encodeURIComponent(target.user ?? '')}:${encodeURIComponent(target.password ?? '')}@127.0.0.1:${port}/${target.database}` }
}
