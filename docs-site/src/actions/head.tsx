import { metaFor } from '../../scripts/seo.mjs'

export function headTags({ title, description, canonical }: { title: string; description: string; canonical: string }) {
  const { links, meta } = metaFor({ title: title.replace(/ · Legan Docs$/, ''), description, canonical })
  return (
    <>
      {links.map(link => <link key={link.href} {...link} />)}
      {meta.map(item => <meta key={item.property ?? item.name} {...item} />)}
    </>
  )
}
