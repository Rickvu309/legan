import { lineOf, linkOf, ON_FOR_EVERYONE, PRODUCTS, STEPS } from '../products.js'
import { CHAPTERS } from './chapters.mjs'
import { checkClaims } from './claims.mjs'
import { buildPage, escape, landingFont, legalLinks } from './pages.mjs'
import { pathOf, waitingParts } from './product-pages.mjs'

export const OVERVIEW = 'https://docs.legan.app/how-it-works/how-the-products-fit'

const anchorOf = ({ name }) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-')

const linkTo = (product, published, docs = OVERVIEW) => published.products ? pathOf(product.key) : docs

function chapterOf(product, on, published) {
  const { door: [first, rest], docs, line } = CHAPTERS[product.key]
  const address = linkOf(product)
  return {
    name: escape(product.name),
    stage: escape(product.stage),
    anchor: anchorOf(product),
    door: `${first} ${rest}`,
    doorLines: `<span>${first}</span> ${rest}`,
    line: escape([line, product.note && checkClaims(product, product.note, on)].filter(Boolean).join(' ')),
    read: linkTo(product, published, docs),
    open: address ? `<a class="button" href="${address}">Open Legan ${escape(product.name)}</a>` : '',
  }
}

const alsoHtml = (product, on, published) => `<div class="product">
        <h3><a href="${linkTo(product, published)}">${escape(product.name)}</a> <span>${escape(product.stage)}</span></h3>
        <p>${escape(checkClaims(product, lineOf(product, on), on))}${waitingParts(product, on).map(part => ` <span>${part}</span>`).join('')}</p>
      </div>`

function stepValues(steps, on) {
  if (steps.length !== 5) throw new Error(`The picture on the home page has five steps, and the product list has ${steps.length}. Change site/src/partials/homeSteps.html and this number together.`)
  return steps.flatMap(({ who, text }, i) => [[`step${i + 1}.who`, escape(who)], [`step${i + 1}.text`, escape(checkClaims({ name: who }, text, on))]])
}

export function homePage({ products = PRODUCTS, steps = STEPS, on = ON_FOR_EVERYONE, published, css = '', images = [], script, blueprint }) {
  for (const key of Object.keys(CHAPTERS)) if (!products.some(product => product.key === key)) throw new Error(`The home page has a chapter for ${key}, which is not in the product list. Change its key in site/scripts/home.mjs and site/src/home.html.`)
  const chapters = products.filter(product => Object.hasOwn(CHAPTERS, product.key))
  const values = chapters.flatMap(product => Object.entries(chapterOf(product, on, published)).map(([field, value]) => [`${product.key}.${field}`, value]))
  return buildPage('home.html', {
    css,
    font: landingFont,
    images,
    values: {
      ...Object.fromEntries([...values, ...stepValues(steps, on)]),
      home: '/',
      login: '/login',
      signup: '/signup',
      script,
      blueprint,
      overview: OVERVIEW,
      nav: chapters.map(product => `<a href="#${anchorOf(product)}">${escape(product.name)}</a>\n      `).join(''),
      also: products.filter(product => !chapters.includes(product)).map(product => alsoHtml(product, on, published)).join('\n      '),
      products: products.map(product => `<a href="${linkTo(product, published)}">${escape(product.name)}</a>`).join('\n      '),
      legal: legalLinks(published),
    },
  })
}
