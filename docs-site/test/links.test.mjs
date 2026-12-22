import { test } from 'node:test'
import assert from 'node:assert/strict'
import { findBrokenLinks } from '../scripts/links.mjs'

const pages = [
  { url: '/', file: 'docs/index.mdx', html: '<h2 id="start-here">Start</h2><a href="/learn">L</a><a href="#start-here">S</a><a href="/learn#tips">T</a><a href="https://legan.app">E</a>' },
  { url: '/learn', file: 'learn/index.mdx', html: '<h2 id="tips">Tips</h2><a href="/missing">M</a><a href="#nowhere">N</a><a href="/#start-here">H</a><a href="/assets/docs.css">A</a>' },
]

test('reports links to missing pages and anchors with the source file', () => {
  const broken = findBrokenLinks(pages, path => path === '/assets/docs.css')
  assert.deepEqual(broken, [
    'content/learn/index.mdx: /missing goes to no page',
    'content/learn/index.mdx: #nowhere names no heading on /learn',
  ])
})

test('a trailing slash still finds the page', () => {
  assert.deepEqual(findBrokenLinks([{ url: '/learn', file: 'a', html: '<a href="/learn/">x</a>' }]), [])
})
