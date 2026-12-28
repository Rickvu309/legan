export const inventoryOf = all => ({
  Components: all.filter(e => e.type === 'docs' && /^(Atoms|Molecules|Organisms|Templates)\//.test(e.title)).map(e => e.id),
  Foundations: all.filter(e => e.type === 'docs' && e.title.startsWith('Foundations/')).map(e => e.id),
  Pages: all.filter(e => e.type === 'story' && e.title.startsWith('Pages/'))
    .map(e => ({ id: e.id, name: e.name, group: e.title.split('/')[1] })),
})

export function linkFault(name, inventory, links, sources) {
  const expected = name === 'Pages' ? inventory.Pages.map(p => p.id) : inventory[name]
  const missing = expected.filter(entry => !links.includes(entry))
  const extra = sources ? [] : links.filter(entry => !expected.includes(entry))
  if (missing.length || extra.length || (!sources && links.length !== expected.length)) {
    const describe = id => sources ? `${sources.get(id)} (${id})` : id
    return name + ' links differ from the catalog: ' + [...missing, ...extra].map(describe).join(', ')
  }
  return ''
}
