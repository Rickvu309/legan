const WRITTEN = 'the tools whose names start with mcp__legan__'

export const toolsNamedFor = (rules: string, prefix: string | null): string =>
  prefix === null ? rules : rules.replaceAll(WRITTEN, () => WRITTEN.replace('mcp__legan__', () => prefix))

export const picturesRule = (atOnce: number | null): string | null =>
  atOnce === null ? null : `When you look at slides, take pictures of at most ${atOnce} slides in one call. You see only the first ${atOnce} pictures of an answer; take the others in the next call.`

export const buildsSlides = (tools: { allow: readonly string[] } | null): boolean => !!tools?.allow.some(name => name.startsWith('mcp__legan__airdesign_'))
