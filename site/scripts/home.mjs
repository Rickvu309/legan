import { lineOf, linkOf, ON_FOR_EVERYONE, PRODUCTS, STEPS } from '../products.js'
import { homeCard, shareValues } from './cards.mjs'
import { CHAPTERS } from './chapters.mjs'
import { checkClaims } from './claims.mjs'
import copy from './home-products.json' with { type: 'json' }
import { buildPage, escape, landingFont, legalLinks } from './pages.mjs'
import { pathOf, waitingParts } from './product-pages.mjs'

export const OVERVIEW = 'https://docs.legan.app/how-it-works/how-the-products-fit'
const order = ['task', 'bot', 'factory', 'router']
const close = '<div class="detail">LEGAN<button aria-label="Close" data-close><svg viewBox="0 0 20 20"><path d="m4 4 12 12M4 16 16 4"/></svg></button></div>'

const photoSet = photo => [1800, 2560, 3600].map((width, i) => `/${photo}${['', '-medium', '-large'][i]}.webp ${width}w`).join(', ')

const linkTo = (product, published, docs = OVERVIEW) => published.products ? pathOf(product.key) : docs

function chapter(product, i, on, published) {
  const card = copy[product.key]
  const name = escape(product.name)
  const address = linkOf(product)
  const stage = escape(product.stage)
  const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-')
  const icon = `<svg aria-hidden="true" viewBox="0 0 24 24">${card.icon}</svg>`
  const safe = (line) => escape(checkClaims(product, line, on))
  const note = product.note ? safe(product.note) : ''
  const headline = card.title.split('<br>').map(safe)
  const intro = safe(card.intro)
  const alt = escape(card.alt)
  const label = safe(card.label)
  const info = CHAPTERS[product.key]
  const read = info
    ? `<a class="read" href="${linkTo(product, published, info.docs)}">Read about ${name} <svg><use href="#ne"/></svg></a>`
    : `<a href="https://docs.legan.app/${card.path}">Read the guide <svg aria-hidden="true"><use href="#ne"/></svg></a>`
  const extra = product.minor
    ? `<div class="product"><h3><a href="${linkTo(product, published)}">${name}</a> <span>${stage}</span></h3>
    <p>${safe(lineOf(product, on))}${waitingParts(product, on)
      .map((part) => ` <span>${part}</span>`)
      .join('')}</p></div>`
    : ''
  return {
    name,
    note,
    intro,
    alt,
    title: headline.map(line => `<span><span>${line}</span></span>`).join(' '),
    tab: `<button class="tab" data-show="${i}" aria-pressed="${i === 0}"
      data-photo="${card.photo}" data-src="/${card.photo}.webp" data-srcset="${photoSet(card.photo)}" data-alt="${alt}" data-intro="${intro}"
      data-first="${headline[0]}" data-second="${headline[1]}">${icon}<span><strong>${name}</strong><small>${label}</small></span></button>`,
    plate: `<div class="tile" style="z-index:${4 - i}"><button data-select="${i}" aria-label="Show ${name}" tabindex="-1"><img loading="lazy" draggable="false" src="/layer-${card.layer}.webp" srcset="/layer-${card.layer}.webp 800w, /layer-${card.layer}-large.webp 1300w" sizes="(max-width:900px) min(88vw, 38svh), min(50vw, 88svh)" alt=""></button></div>`,
    pane: `<div class="pane" id="${id}">
      <button id="s${i}" class="switch" aria-expanded="${i === 0}" aria-controls="e${i}" data-select="${i}">${icon}${name}<span class="plus"></span></button>
      <div id="e${i}" class="example" role="region" aria-labelledby="s${i}"><div><div>
        <p>${safe(card.example)}</p>
        <button data-dialog="product-${i}">Explore ${name}<svg><use href="#ne"/></svg></button>
      </div></div></div>
    </div>`,
    menu: `<button class="menu-choice" data-show="${i}">${icon}${name}<span>${label}</span></button>`,
    details: `<dialog id="product-${i}" aria-labelledby="name-${i}" class="product-panel"><div class="panorama" data-photo="${card.photo}">${close}</div>
      <h2 id="name-${i}">Legan ${name} <span>${stage}</span></h2>
      ${info ? `<p>${safe(info.line)}${note ? ' ' + note : ''}</p>` : ''}
      <p>${safe(card.details)}</p>
      <div class="links">${address ? `<a class="btn" href="${escape(address)}">Open Legan ${name}</a>` : ''}
      ${read}</div>
    </dialog>`,
    extra,
    footer: `<a href="${linkTo(product, published)}">${name}</a>`,
  }
}

function stepValues(steps, on) {
  if (steps.length !== 5)
    throw new Error(
      `The picture on the home page has five steps, and the product list has ${steps.length}. Change site/src/partials/homeSteps.html and this number together.`,
    )
  return steps.flatMap(({ who, text }, i) => [
    [`step${i + 1}.who`, escape(who)],
    [`step${i + 1}.text`, escape(checkClaims({ name: who }, text, on))],
  ])
}

export function homePage({ products = PRODUCTS, steps = STEPS, on = ON_FOR_EVERYONE, published, css = '', images = [], script }) {
  const chapters = order.map((key, i) => {
    const product = products.find((item) => item.key === key)
    if (!product) throw new Error(`The home page has a chapter for ${key}, which is not in the product list.`)
    return chapter(product, i, on, published)
  })
  const join = (key) => chapters.map((item) => item[key]).join('\n')
  const { name, note } = chapters[order.indexOf('factory')]
  return buildPage('home.html', {
    css,
    font: landingFont,
    images,
    values: {
      ...shareValues(homeCard),
      ...Object.fromEntries(stepValues(steps, on)),
      ...Object.fromEntries(order.map((key, i) => [key + '.name', chapters[i].name])),
      title: chapters[0].title,
      intro: chapters[0].intro,
      alt: chapters[0].alt,
      photos: photoSet(copy.task.photo),
      sizes: '(max-width:900px) max(100vw, 101svh), max(105vw, 150svh)',
      factoryQuestion: note
        ? `<details><summary>Who can use ${name}?<span class="plus"></span></summary><p>${note}</p></details>`
        : '',
      tabs: join('tab'),
      plates: join('plate'),
      panes: join('pane'),
      menu: join('menu'),
      details: join('details'),
      products: join('footer'),
      also: join('extra'),
      overview: OVERVIEW,
      close,
      script,
      legal: legalLinks(published),
    },
  })
}
