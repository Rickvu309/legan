import { PathLink } from './Place.tsx'

const MOST = 5

export function Unnamed({ paths }: { paths: readonly string[] }) {
  if (!paths.length) return null
  const more = paths.length - MOST
  return (
    <section className="fac-rv-unnamed" aria-label="Not explained">
      <h3>Not explained</h3>
      <p>The agent’s list doesn’t name {paths.length === 1 ? 'this file' : `these ${paths.length.toLocaleString('en-US')} files`}.</p>
      <ul>{paths.slice(0, MOST).map(path => <li key={path}><PathLink path={path} /></li>)}{more > 0 && <li>and {more.toLocaleString('en-US')} more, marked below</li>}</ul>
    </section>
  )
}
