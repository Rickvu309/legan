import { noteProblem } from '../verify/core/annotate.mjs'
import { ROLES } from '../verify/core/roles.mjs'

export const THEMES = ['light', 'dark']
export const WIDTH = { min: 320, max: 2560, fallback: 1440 }
export const HEIGHT = 900
export const MAX_TARGETS = 12
export const MAX_MARKS = 4
export const AREA = 'area'
const MAX_STEPS = 80
const MAX_STEP = 400
const STORY = /^[a-z0-9][a-z0-9-]*--[a-z0-9][a-z0-9-]*$/
const ROUTE = /^\/[A-Za-z0-9/_?=&.%~-]*$/
const WORDS = String.raw`[^"[\]|<>\x60\\\u0000-\u001f\u007f]+`
const PAGE = new RegExp(String.raw`^(docs|site):(\/[A-Za-z0-9/_.-]*)(?:#(?:([A-Za-z0-9_-]+)|"(?=[^"]*[^"\s])(${WORDS})"))?$`)
const SHOT = /^shot\s+(\S+)/
const CONTROL = /[\u0000-\u001f\u007f]/

export function shotName(steps) {
  return String(steps.at(-1) ?? '').trim().match(SHOT)?.[1] ?? null
}

export function pageOf(target) {
  const [, site, path, heading, words] = String(target.page).match(PAGE) ?? []
  return site ? { site, path, heading, ...(words ? { words } : {}) } : null
}

export function checkTarget(target) {
  if (!target || typeof target !== 'object' || Array.isArray(target)) return { problem: 'A target is an object with story, route, page or steps.' }
  const kinds = ['story', 'route', 'page', 'steps'].filter(key => target[key] !== undefined)
  if (kinds.length !== 1) return { problem: 'A target names exactly one of story, route, page or steps.' }
  const [kind] = kinds
  const extra = Object.keys(target).filter(key => key !== kind && key !== 'marks' && !(kind !== 'steps' && ['theme', 'width'].includes(key)) && !(kind === 'story' && key === 'played'))
  if (extra.length) return { problem: `A ${kind} target takes no ${extra.join(', ')}.` }
  const checked = marksOf(target.marks, kind)
  if (checked.problem) return checked
  const marks = checked.marks.length ? { marks: checked.marks } : {}
  if (kind === 'steps') {
    const steps = target.steps
    if (!Array.isArray(steps) || !steps.length || steps.length > MAX_STEPS || steps.some(step => typeof step !== 'string' || !step.trim() || step.length > MAX_STEP || CONTROL.test(step))) {
      return { problem: `A steps target is a list of 1 to ${MAX_STEPS} one-line drive steps.` }
    }
    if (!shotName(steps)) return { problem: 'A steps target ends in a shot step, such as "shot inbox": that picture is the one compared.' }
    return { target: { steps, ...marks } }
  }
  const theme = target.theme ?? 'light'
  const width = target.width ?? WIDTH.fallback
  if (target.played !== undefined && target.played !== true) return { problem: 'played is true or left out: a story is shot at rest unless it is true.' }
  if (!THEMES.includes(theme)) return { problem: `theme is light or dark, not ${theme}.` }
  if (!Number.isInteger(width) || width < WIDTH.min || width > WIDTH.max) return { problem: `width is a whole number of CSS pixels from ${WIDTH.min} to ${WIDTH.max}.` }
  if (kind === 'story' && !STORY.test(String(target.story))) return { problem: `${JSON.stringify(target.story)} is not a Storybook story id such as components-button--playground.` }
  if (kind === 'route' && (!ROUTE.test(String(target.route)) || target.route.length > 200)) return { problem: `${JSON.stringify(target.route)} is not an app route such as /inbox or /team/mkt/issues?view=board.` }
  if (kind === 'page' && (!pageOf(target) || target.page.length > 200)) return { problem: `${JSON.stringify(target.page)} is not a page of the guide or the site, such as docs:/your-computer/hub#sign-in, docs:/your-computer/hub#"words on the page" or site:/privacy. The words hold no quote, bracket, bar, backtick or backslash.` }
  return { target: { [kind]: target[kind], theme, width, ...(target.played ? { played: true } : {}), ...marks } }
}

export function markProblem(mark, kind) {
  if (!mark || typeof mark !== 'object' || Array.isArray(mark) || Object.keys(mark).some(key => !['role', 'name', 'note'].includes(key))) return 'A mark is an object with role, name and note.'
  const { role, name, note } = mark
  const named = `mark ${role} ${name}`.trim()
  if (role === AREA) {
    if (!/^[1-9]\d?$/.test(String(name))) return `"${named}" names no area. Changed areas are numbered from 1, as the line for the pair lists them: area 1 = Sources are links now.`
  } else {
    if (!ROLES.includes(role)) return `"${named}" names no ARIA role and no area. Write <role> <name> = <note>, such as button Send = Sends the reply at once, or area <n> = <note>.`
    if (typeof name !== 'string' || !name.trim() || name.trim() === '~' || name.length > 200 || CONTROL.test(name)) return `"${named}" names a role but no name. Write ${role} <name> = <note>.`
    if (kind === 'steps') return `"${named}": a drive takes only area marks, since its page is gone once it is shot. Shoot that state as a story or a route to mark a control.`
    if (kind === 'picture') return `"${named}": a picture you took has no page to find a control in. Mark its changed areas, area <n> = <note>, or let CI take the pair with --ci and mark the control there.`
  }
  const problem = noteProblem(typeof note === 'string' ? note : '')
  return problem ? `"${named}" ${problem}` : null
}

export function marksOf(marks, kind) {
  if (marks === undefined) return { marks: [] }
  if (!Array.isArray(marks) || !marks.length || marks.length > MAX_MARKS) return { problem: `marks is a list of 1 to ${MAX_MARKS} marks; a fifth note belongs in a second picture.` }
  const problem = marks.map(mark => markProblem(mark, kind)).find(Boolean)
  if (problem) return { problem }
  const clean = marks.map(({ role, name, note }) => ({ role, name: String(name).trim(), note: note.trim() }))
  const twice = clean.find((mark, at) => clean.findIndex(other => other.role === mark.role && other.name === mark.name) !== at)
  if (twice) return { problem: `"mark ${twice.role} ${twice.name}" is marked twice; give it one note.` }
  return { marks: clean }
}

export function parseMark(text) {
  const line = String(text ?? '').trim()
  const at = line.indexOf(' = ')
  if (at < 0) throw new Error(`--mark "${line}" reads as <role> <name> = <note>, such as --mark 'button Send = Sends the reply at once', or area <n> = <note> for a changed area the line numbers.`)
  const control = line.slice(0, at).trim()
  const space = control.indexOf(' ')
  return { role: space < 0 ? control : control.slice(0, space), name: space < 0 ? '' : control.slice(space + 1).trim(), note: line.slice(at + 3).trim() }
}

const OPTION_KINDS = { story: 'story', route: 'route', page: 'page', drive: 'steps' }

export function targetsOf(tokens) {
  const targets = []
  for (const token of tokens) {
    if (token.kind !== 'option') continue
    if (OPTION_KINDS[token.name]) targets.push(parseTarget(OPTION_KINDS[token.name], token.value))
    if (token.name !== 'mark') continue
    const last = targets.at(-1)
    if (!last) throw new Error(`--mark "${token.value}" comes before any target. Put it after the --story, --route, --page or --drive it marks.`)
    last.marks = [...(last.marks ?? []), parseMark(token.value)]
  }
  return targets
}

export function checkTargets(targets) {
  if (!Array.isArray(targets) || !targets.length || targets.length > MAX_TARGETS) return { problems: [`targets is a list of 1 to ${MAX_TARGETS} targets.`], targets: [] }
  const checked = targets.map(checkTarget)
  return { problems: checked.flatMap(c => c.problem ? [c.problem] : []), targets: checked.map(c => c.target) }
}

export function parseTarget(kind, text) {
  if (kind === 'steps') {
    let steps
    try {
      steps = JSON.parse(text)
    } catch {
      throw new Error(`--drive takes a JSON list of steps, such as '["sign-in","go /inbox","shot inbox"]'.`)
    }
    return { steps }
  }
  const [, quoted, after] = kind === 'page' && String(text).match(/^([^"]*"[^"]*")(?::(.*))?$/) || []
  const [first, ...rest] = quoted ? [quoted, ...(after?.split(':') ?? [])] : String(text).split(':')
  const value = kind === 'page' && !quoted && rest.length ? `${first}:${rest.shift()}` : first
  const target = { [kind]: value }
  for (const part of rest) {
    if (THEMES.includes(part)) target.theme = part
    else if (/^\d+$/.test(part)) target.width = Number(part)
    else if (kind === 'story' && part === 'played') target.played = true
    else throw new Error(`${text}: after the ${kind} come :light or :dark${kind === 'story' ? ', :played' : ''} and :<width>, not :${part}.`)
  }
  return target
}

export function labelOf(target) {
  if (target.steps) return `drive, ${shotName(target.steps)}`
  const kind = ['story', 'route', 'page'].find(key => target[key])
  return `${kind} ${target[kind]}, ${target.theme}, ${target.width}px${target.played ? ', played' : ''}`
}

export function slugOf(target, at) {
  const name = target.steps ? shotName(target.steps) : target.story ?? target.route ?? target.page
  const slug = String(name).replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '') || 'target'
  return `${String(at + 1).padStart(2, '0')}-${slug}${target.theme && target.theme !== 'light' ? `-${target.theme}` : ''}${target.width && target.width !== WIDTH.fallback ? `-${target.width}` : ''}${target.played ? '-played' : ''}`
}
