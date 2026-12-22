import type { ComponentType } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { DesignSystemProvider } from '../../app/src/design-system/index.ts'
import { Document } from './page/Document.tsx'
import { NotFound, Shell } from './page/Shell.tsx'
import type { Assets, OutlineItem, PageNode, Tab } from './page/types.ts'
import { components } from './mdx/components.tsx'
import { BuildContext } from './context.ts'

interface MdxModule {
  default: ComponentType<{ components: typeof components }>
  outline: OutlineItem[]
}

const modules = {
  ...import.meta.glob<MdxModule>('/content/**/*.mdx', { eager: true }),
  ...import.meta.glob<MdxModule>('/test/fixtures/*.mdx', { eager: true }),
}

export interface RenderInput {
  tabs: Tab[]
  page: PageNode
  prev: PageNode | null
  next: PageNode | null
  assets: Assets
  origin: string
  hasPublicFile: (path: string) => boolean
  readPublicFile: (path: string) => Uint8Array | null
  module?: string
  warn: (message: string) => void
}

const doctype = (html: string) => '<!doctype html>' + html

export function renderPage({ tabs, page, prev, next, assets, origin, hasPublicFile, readPublicFile, module, warn }: RenderInput) {
  const mod = modules[module ?? '/content/' + page.file]
  if (!mod) throw new Error(`content/${page.file} was not compiled`)
  const Content = mod.default
  return doctype(renderToStaticMarkup(
    <Document title={`${page.title} · Legan Docs`} description={page.description} canonical={origin + page.url} assets={assets}>
      <BuildContext.Provider value={{ file: page.file, hasPublicFile, readPublicFile, warn }}>
        <DesignSystemProvider>
          <Shell tabs={tabs} page={page} outline={mod.outline} prev={prev} next={next}>
            <Content components={components} />
          </Shell>
        </DesignSystemProvider>
      </BuildContext.Provider>
    </Document>,
  ))
}

export function renderNotFound({ tabs, assets, origin }: Pick<RenderInput, 'tabs' | 'assets' | 'origin'>) {
  return doctype(renderToStaticMarkup(
    <Document title="Page not found · Legan Docs" description="This page does not exist." canonical={origin + '/404'} assets={assets}>
      <DesignSystemProvider>
        <NotFound tabs={tabs} />
      </DesignSystemProvider>
    </Document>,
  ))
}
