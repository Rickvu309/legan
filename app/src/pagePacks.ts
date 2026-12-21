import type { ComponentType } from 'react'

export type PageProps = { params: Record<string, string>; query: Record<string, string>; path: string; under?: string | null }
export type PackRoute = { path: string; area?: string; layout?: string; Component: ComponentType<PageProps> }
export type PagePack = { routes: PackRoute[]; Host?: ComponentType }
export type PageRoute = { path: string; area?: string | undefined; layout?: string | undefined; pack: string }

const modules = import.meta.glob<PagePack>('./pages/*/index.tsx', { eager: true })
const packOf = (file: string) => file.split('/')[2]!
const packs: Record<string, PagePack> = Object.fromEntries(Object.entries(modules).map(([file, module]) => [packOf(file), module]))

export const pageRoutes: PageRoute[] = Object.entries(packs)
  .flatMap(([pack, module]) => (module.routes || []).map(({ path, area, layout }) => ({ path, area, layout, pack })))
export const packNames = Object.keys(packs)
export const loadedPack = (pack: string): PagePack | undefined => packs[pack]
export const loadPack = (pack: string): Promise<PagePack | undefined> => Promise.resolve(packs[pack])
export const onPackLoad: (listener: () => void) => () => void = () => () => {}
export const prefetchPacks = () => {}
