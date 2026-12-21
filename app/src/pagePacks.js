const modules = import.meta.glob('./pages/*/index.{jsx,tsx}', { eager: true })
const packOf = file => file.split('/')[2]
const packs = Object.fromEntries(Object.entries(modules).map(([file, module]) => [packOf(file), module]))

export const pageRoutes = Object.entries(packs)
  .flatMap(([pack, module]) => (module.routes || []).map(({ path, area, layout }) => ({ path, area, layout, pack })))
export const packNames = Object.keys(packs)
export const loadedPack = pack => packs[pack]
export const loadPack = pack => Promise.resolve(packs[pack])
export const onPackLoad = () => () => {}
export const prefetchPacks = () => {}
