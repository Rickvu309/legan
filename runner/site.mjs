import { dirname } from 'node:path'

const KNOWN = [
  { needs: 'next', name: 'Next.js', build: 'next build', out: ['out'], serve: 'next start -H 127.0.0.1 -p "$PORT"' },
  { needs: 'nuxt', name: 'Nuxt', build: 'nuxt build', out: ['.output/public', 'dist'], serve: 'node .output/server/index.mjs' },
  { needs: '@sveltejs/kit', name: 'SvelteKit', build: 'vite build', out: ['build'], serve: 'vite preview --host 127.0.0.1 --port "$PORT" --strictPort' },
  { needs: 'astro', name: 'Astro', build: 'astro build', out: ['dist'], serve: 'astro preview --host 127.0.0.1 --port "$PORT"' },
  { needs: '@11ty/eleventy', name: 'Eleventy', build: 'eleventy', out: ['_site', 'dist', 'build'] },
  { needs: 'vite', name: 'Vite', build: 'vite build', out: ['dist', 'build'], serve: 'vite preview --host 127.0.0.1 --port "$PORT" --strictPort', oneView: true },
]
const PLAIN = ['dist', 'build', 'out', '_site']
const MOST_FOLDERS = 20

const above = path => path === '.' ? ['.'] : [path, ...above(dirname(path))]

export function siteIn(text, dir, locks = []) {
  let read
  try {
    read = JSON.parse(text)
  } catch {
    return null
  }
  const needs = { ...read?.dependencies, ...read?.devDependencies }
  const known = KNOWN.find(one => Object.hasOwn(needs, one.needs))
  const script = typeof read?.scripts?.build === 'string' && read.scripts.build.trim() ? `${locks.some(name => name.startsWith('bun.lock')) ? 'bun' : 'npm'} run build` : null
  if (!known && !script) return null
  const { name = null, build, out = PLAIN, serve = null, oneView = false } = known ?? {}
  return { name, dir, build: script ?? build, out, serve, oneView }
}

export async function siteOf(paths, head, { mine }) {
  const folders = [...new Set(paths.flatMap(path => above(dirname(path))))].toSorted((a, b) => b.length - a.length).slice(0, MOST_FOLDERS)
  const [named, ...found] = await Promise.all([
    mine(['ls-tree', '--name-only', head]).catch(() => ''),
    ...folders.map(dir => mine(['show', `${head}:${dir === '.' ? '' : `${dir}/`}package.json`]).catch(() => null)),
  ])
  const nearest = found.findIndex(text => text !== null)
  return nearest < 0 ? null : siteIn(found[nearest], folders[nearest], named.split('\n'))
}
