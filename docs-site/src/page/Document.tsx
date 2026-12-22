import type { DocumentProps } from './types.ts'
import { headTags } from '../actions/head.tsx'

export function Document({ title, description, canonical, assets, children }: DocumentProps) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{title}</title>
        <meta name="description" content={description} />
        <link rel="canonical" href={canonical} />
        {headTags({ title, description, canonical })}
        <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
        <link rel="preload" href={assets.font} as="font" type="font/woff2" crossOrigin="" />
        <script src={assets.themeScript} />
        {assets.css.map(href => <link key={href} rel="stylesheet" href={href} />)}
        <script type="module" src={assets.clientScript} />
      </head>
      <body className="docs">{children}</body>
    </html>
  )
}
