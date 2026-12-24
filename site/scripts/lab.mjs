import { buildCss, buildPage, landingFont as font, legalLinks } from './pages.mjs'
import { PUBLISHED } from './published.mjs'

export const LAB = 'https://lab.legan.app'
const SITE = 'https://legan.app'

const PRODUCTS = [
  { name: 'Task', address: 'https://task.legan.app', open: true },
  { name: 'Factory', address: 'https://factory.legan.app', open: true },
  { name: 'Router', address: 'https://router.legan.app', open: false },
  { name: 'Bot', address: 'https://bot.legan.app', open: false },
]

const STAGES = {
  Exploring: { means: 'We are building it. You cannot try it.', needs: ['decideBy'], never: ['link', 'learned'] },
  'Trying it': { means: 'You can try it. The page says what you need and when we decide.', needs: ['decideBy', 'needs', 'link'], never: ['learned'] },
  'Became part of a product': { means: 'The page gives the date and what we learned.', needs: ['learned'], never: [] },
  Ended: { means: 'The page gives the date and what we learned.', needs: ['learned'], never: [] },
}

const FIELDS = ['name', 'question', 'stage', 'firstShown', 'lastChanged', 'decideBy', 'needs', 'link', 'learned']
const DATES = ['firstShown', 'lastChanged', 'decideBy']

const escape = text => text.replace(/[&<>"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char])
const isDate = text => /^\d{4}-\d\d-\d\d$/.test(text) && new Date(`${text}T00:00:00Z`).toJSON()?.startsWith(text)
const words = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
const time = date => `<time datetime="${date}">${words.format(new Date(`${date}T00:00:00Z`))}</time>`

export const labDate = now => now.toISOString().slice(0, 10)

function checkEntry(entry) {
  const refuse = why => { throw new Error(`Lab entry ${JSON.stringify(entry.name ?? null)}: ${why}`) }
  if (!Object.hasOwn(STAGES, entry.stage)) refuse(`unknown stage ${JSON.stringify(entry.stage)}. Use one of ${Object.keys(STAGES).join(', ')}`)
  for (const field of Object.keys(entry)) if (!FIELDS.includes(field)) refuse(`unknown field ${field}`)
  const { needs, never } = STAGES[entry.stage]
  for (const field of ['name', 'question', 'firstShown', 'lastChanged', ...needs]) if (!entry[field]) refuse(`"${entry.stage}" needs ${field}`)
  for (const field of never) if (entry[field]) refuse(`"${entry.stage}" cannot have ${field}`)
  for (const field of DATES) if (entry[field] && !isDate(entry[field])) refuse(`${field} must be a date such as 2026-12-24`)
  if (entry.link && !/^https:\/\/\S+$/.test(entry.link)) refuse('link must be an https address')
}

function entryHtml(entry) {
  checkEntry(entry)
  const facts = [
    ['Stage', entry.stage],
    ['First shown', time(entry.firstShown)],
    ['Last changed', time(entry.lastChanged)],
    entry.decideBy && ['Decide by', time(entry.decideBy)],
    entry.needs && ['What you need', escape(entry.needs)],
    entry.learned && ['What we learned', escape(entry.learned)],
  ].filter(Boolean)
  return `<article class="lab-entry">
      <h3>${escape(entry.name)}</h3>
      <p>${escape(entry.question)}</p>
      <dl>${facts.map(([term, value]) => `<div><dt>${term}</dt><dd>${value}</dd></div>`).join('')}</dl>
      ${entry.link ? `<a href="${escape(entry.link)}">Try ${escape(entry.name)}</a>` : ''}
    </article>`
}

const list = (type, items) => new Intl.ListFormat('en-GB', { type }).format(items)

const labCss = (...styles) => buildCss({ font, display: 'optional', styles })

export const labPage = ({ entries, date }) => buildPage('lab.html', {
  css: labCss('frame.css', 'reading.css', 'lab.css'),
  font,
  values: {
    home: `${SITE}/`,
    login: `${SITE}/login`,
    nav: '',
    legal: legalLinks(PUBLISHED, SITE),
    address: `${LAB}/`,
    products: list('disjunction', PRODUCTS.map(({ name }) => name)),
    working: list('conjunction', PRODUCTS.filter(({ open }) => open).map(({ name, address }) => `<a href="${address}">Legan ${name}</a>`)),
    entries: entries.length
      ? `<h2 id="experiments">Experiments</h2>\n    ${entries.map(entryHtml).join('\n    ')}`
      : `<h2 id="experiments" class="lab-nothing">Nothing to try yet, as of ${time(date)}.</h2>`,
    stages: Object.entries(STAGES).map(([stage, { means }]) => `<div><dt>${stage}</dt><dd>${means}</dd></div>`).join('\n      '),
  },
})

export const labMissing = () => buildPage('404.html', {
  css: labCss(),
  font,
  values: { place: 'Legan Lab' },
})
