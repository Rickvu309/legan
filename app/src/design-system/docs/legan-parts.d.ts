declare module 'virtual:legan-parts' {
  import type { CatalogPart, OverviewSection } from './Overview.tsx'
  const catalog: Record<string, CatalogPart>
  export default catalog
  export const pageSections: OverviewSection[]
}
