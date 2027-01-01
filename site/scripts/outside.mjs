import { pathToFileURL } from 'node:url'
import { linkOf, PRODUCTS } from '../products.js'

export const OUTSIDE = [
  'https://docs.legan.app',
  'https://docs.legan.app/channels/telegram',
  'https://docs.legan.app/get-started/connect-your-computer',
  'https://docs.legan.app/get-started/quickstart',
  'https://docs.legan.app/how-it-works/how-the-products-fit',
  'https://docs.legan.app/resources/changelog',
  'https://docs.legan.app/software-factory',
  'https://docs.legan.app/your-computer/claude-code-and-codex',
  'https://docs.legan.app/your-computer/what-runs-where',
  'https://design.legan.app',
  'https://lab.legan.app',
  'https://unsplash.com/photos/3sR_0NhWMEI',
  'https://unsplash.com/photos/JWGfewJNPr8',
  'https://www.pexels.com/photo/employee-in-headphones-working-on-a-computer-6804086/',
  'https://www.pexels.com/photo/lights-in-buildings-at-night-17316539/',
  'https://www.pexels.com/photo/man-in-gray-suit-standing-beside-black-car-8425378/',
  'https://www.pexels.com/photo/man-in-white-long-sleeve-shirt-getting-measurement-of-a-scale-model-with-ruler-6615231/',
  'https://www.pexels.com/photo/sunset-sunlight-reflecting-in-windows-15195558/',
  'https://www.pexels.com/photo/two-women-and-man-sitting-at-a-table-in-a-lobby-16585160/',
]

async function answers(address) {
  try {
    const { status, url } = await fetch(address, { signal: AbortSignal.timeout(15000) })
    return { address, ok: status === 200, says: `${status}${url.replace(/\/$/, '') === address ? '' : ` at ${url}`}` }
  } catch (error) {
    return { address, ok: false, says: error.cause?.code ?? error.message }
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const results = await Promise.all([...OUTSIDE, ...PRODUCTS.map(linkOf).filter(Boolean)].map(answers))
  for (const { address, ok, says } of results) console.log(`${ok ? 'ok  ' : 'FAIL'}  ${address}  ${says}`)
  process.exit(results.every(({ ok }) => ok) ? 0 : 1)
}
