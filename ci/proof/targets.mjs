export const THEMES = ['light', 'dark']
export const WIDTH = { min: 320, max: 2560, fallback: 1440 }
export const HEIGHT = 900
export const MAX_TARGETS = 12
const MAX_STEPS = 80
const MAX_STEP = 400
const STORY = /^[a-z0-9][a-z0-9-]*--[a-z0-9][a-z0-9-]*$/
const ROUTE = /^\/[A-Za-z0-9/_?=&.%~-]*$/
const SHOT = /^shot\s+(\S+)/
const CONTROL = /[\u0000-\u001f\u007f]/

export function shotName(steps) {
  return String(steps.at(-1) ?? '').trim().match(SHOT)?.[1] ?? null
}

export function checkTarget(target) {
  if (!target || typeof target !== 'object' || Array.isArray(target)) return { problem: 'A target is an object with story, route or steps.' }
  const kinds = ['story', 'route', 'steps'].filter(key => target[key] !== undefined)
  if (kinds.length !== 1) return { problem: 'A target names exactly one of story, route or steps.' }
  const [kind] = kinds
  const extra = Object.keys(target).filter(key => key !== kind && !(kind !== 'steps' && ['theme', 'width'].includes(key)) && !(kind === 'story' && key === 'played'))
  if (extra.length) return { problem: `A ${kind} target takes no ${extra.join(', ')}.` }
  if (kind === 'steps') {
    const steps = target.steps
    if (!Array.isArray(steps) || !steps.length || steps.length > MAX_STEPS || steps.some(step => typeof step !== 'string' || !step.trim() || step.length > MAX_STEP || CONTROL.test(step))) {
      return { problem: `A steps target is a list of 1 to ${MAX_STEPS} one-line drive steps.` }
    }
    if (!shotName(steps)) return { problem: 'A steps target ends in a shot step, such as "shot inbox": that picture is the one compared.' }
    return { target: { steps } }
  }
  const theme = target.theme ?? 'light'
  const width = target.width ?? WIDTH.fallback
  if (target.played !== undefined && target.played !== true) return { problem: 'played is true or left out: a story is shot at rest unless it is true.' }
  if (!THEMES.includes(theme)) return { problem: `theme is light or dark, not ${theme}.` }
  if (!Number.isInteger(width) || width < WIDTH.min || width > WIDTH.max) return { problem: `width is a whole number of CSS pixels from ${WIDTH.min} to ${WIDTH.max}.` }
  if (kind === 'story' && !STORY.test(String(target.story))) return { problem: `${JSON.stringify(target.story)} is not a Storybook story id such as components-button--playground.` }
  if (kind === 'route' && (!ROUTE.test(String(target.route)) || target.route.length > 200)) return { problem: `${JSON.stringify(target.route)} is not an app route such as /inbox or /team/mkt/issues?view=board.` }
  return { target: { [kind]: target[kind], theme, width, ...(target.played ? { played: true } : {}) } }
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
  const [value, ...rest] = String(text).split(':')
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
  return `${target.story ? 'story' : 'route'} ${target.story ?? target.route}, ${target.theme}, ${target.width}px${target.played ? ', played' : ''}`
}

export function slugOf(target, at) {
  const name = target.steps ? shotName(target.steps) : target.story ?? target.route
  const slug = String(name).replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'target'
  return `${String(at + 1).padStart(2, '0')}-${slug}${target.theme && target.theme !== 'light' ? `-${target.theme}` : ''}${target.width && target.width !== WIDTH.fallback ? `-${target.width}` : ''}${target.played ? '-played' : ''}`
}
