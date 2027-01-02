export const OPEN = { invitations: true, factoryMembers: false, invitationMail: false, conversation: false, notices: true, mailNotices: true, dailyNote: true, mailTryAgain: true, telegramButtons: true, subagents: false, ownSources: false, messagesNow: false, sharedComputers: false, connections: false }

export const EVERYTHING = Object.fromEntries(Object.keys(OPEN).map(name => [name, true]))

export function isOpen(name, open = OPEN) {
  if (!Object.hasOwn(OPEN, name)) throw new Error(`src/held.mjs has no "${name}". It has ${Object.keys(OPEN).join(', ')}`)
  return open[name]
}

const slugOf = path => path.split('/').at(-1).replace(/\.mdx$/, '')
const folderOf = path => path.slice(0, path.lastIndexOf('/'))

export function withoutHeld(entries, open = OPEN) {
  const held = entries.filter(({ frontmatter }) => frontmatter?.waits && !isOpen(frontmatter.waits, open))
  return entries.filter(entry => !held.includes(entry)).map(entry => {
    const slugs = held.filter(({ path }) => entry.meta?.pages && folderOf(path) === folderOf(entry.path)).map(({ path }) => slugOf(path))
    return slugs.length ? { ...entry, meta: { ...entry.meta, pages: entry.meta.pages.filter(name => !slugs.includes(name)) } } : entry
  })
}

const valueOf = (node, name) => node.attributes.find(attribute => attribute.name === name)?.value

function shows(node, open) {
  const [once, until] = [valueOf(node, 'open'), valueOf(node, 'held')]
  if (Boolean(once) === Boolean(until)) throw new Error('<When> takes one of open="…" and held="…"')
  return once ? isOpen(once, open) : !isOpen(until, open)
}

const isEmptied = node => node.type === 'tableRow' && node.children.every(cell => !cell.children.length)

export function keepOpen(node, open = OPEN) {
  if (!node.children) return
  node.children = node.children.flatMap(child => {
    keepOpen(child, open)
    if (child.name === 'When') return shows(child, open) ? child.children : []
    return isEmptied(child) ? [] : [child]
  })
}
