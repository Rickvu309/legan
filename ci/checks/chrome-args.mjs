import { launchers } from './chrome.mjs'

export const summary = 'every Chrome a check or a picture starts takes CHROME_ARGS from app/scripts/chrome.mjs'
export const fix = 'spread ...CHROME_ARGS from app/scripts/chrome.mjs into each launch and add only what that launch needs. It turns font hinting off, so Chrome on Linux gives letters the widths they have on a Mac or Windows screen. The two benchmark launches stay out, so their history stays comparable.'

export const BENCHMARKS = new Set(['app/scripts/bench-cdp.mjs', 'ci/bench-app/cdp.mjs'])

const count = (text, part) => text.split(part).length - 1

export function check({ root }) {
  return launchers(root).filter(({ file }) => !BENCHMARKS.has(file)).flatMap(({ file, text }) => {
    const problems = []
    if (count(text, '...CHROME_ARGS') < count(text, '--user-data-dir')) problems.push(`${file} starts Chrome without CHROME_ARGS.`)
    if (text.includes('--font-render-hinting')) problems.push(`${file} sets --font-render-hinting itself.`)
    return problems
  })
}
