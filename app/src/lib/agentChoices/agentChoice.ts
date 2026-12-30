export type Level = 'read' | 'suggest' | 'act' | 'full'
export type Chosen = 'all' | readonly string[]

export const LEVELS: readonly { id: Level; label: string; note: string }[] = [
  { id: 'read', label: 'Read', note: 'Finds and reads your work. Changes nothing.' },
  { id: 'suggest', label: 'Suggest', note: 'Everything in Read. Also comments, adds issues to triage and suggests changes in Factory.' },
  { id: 'act', label: 'Act', note: 'Everything in Suggest. Also creates and changes issues, projects, documents and Factory records, runs agents and builds.' },
  { id: 'full', label: 'Full control', note: 'Everything in Act. Also approves blueprints, reviews work, delivers pull requests and deletes things you can restore.' },
]

const MOST = 150

export function problemWith(places: { projects: Chosen; repositories: Chosen }): string | null {
  if (places.projects.length === 0) return 'Choose at least one project.'
  const over = (['projects', 'repositories'] as const).find(name => places[name] !== 'all' && places[name].length > MOST)
  return over ? `Choose at most ${MOST} ${over}, or all of them.` : null
}

export const unlessHeld = (event: { repeat: boolean; preventDefault: () => void }): void => { if (event.repeat) event.preventDefault() }

export function placeName(address: string): string {
  const { protocol, host } = new URL(address)
  return protocol === 'https:' || protocol === 'http:' ? host : address
}
