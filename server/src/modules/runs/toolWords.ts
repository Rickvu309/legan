const WRITTEN = 'the tools whose names start with mcp__legan__'

export const toolsNamedFor = (prompt: string, prefix: string): string => prompt.replaceAll(WRITTEN, () => WRITTEN.replace('mcp__legan__', () => prefix))
