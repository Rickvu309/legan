import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { LAB, labDate, labMissing, labPage } from './lab.mjs'
import { landingFont, openDist, src, writeShared } from './pages.mjs'

const dist = openDist('dist-lab')
const entries = JSON.parse(readFileSync(join(src, 'lab-entries.json'), 'utf8'))
writeFileSync(join(dist, 'index.html'), labPage({ entries, date: labDate(new Date()) }))
writeFileSync(join(dist, '404.html'), labMissing())
for (const name of ['robots.txt', 'sitemap.xml']) {
  writeFileSync(join(dist, name), readFileSync(join(src, name), 'utf8').replaceAll('https://legan.app', LAB))
}
writeShared(dist, { fonts: [landingFont] })
console.log('Built', dist)
