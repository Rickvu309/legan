import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { LAB, labDate, labMissing, labPage } from './lab.mjs'
import { landingFont, openDist, sitemap, src, writeShared } from './pages.mjs'

const dist = openDist('dist-lab')
const entries = JSON.parse(readFileSync(join(src, 'lab-entries.json'), 'utf8'))
writeFileSync(join(dist, 'index.html'), labPage({ entries, date: labDate(new Date()) }))
writeFileSync(join(dist, '404.html'), labMissing())
writeFileSync(join(dist, 'robots.txt'), readFileSync(join(src, 'robots.txt'), 'utf8').replaceAll('https://legan.app', LAB))
writeFileSync(join(dist, 'sitemap.xml'), sitemap(LAB, ['/']))
writeShared(dist, { fonts: [landingFont] })
console.log('Built', dist)
