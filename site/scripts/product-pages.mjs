import { join } from 'node:path'
import { lineOf, linkOf, ON_FOR_EVERYONE, PRODUCTS } from '../products.js'
import { productCard, shareValues } from './cards.mjs'
import { CHAPTERS } from './chapters.mjs'
import { checkClaims, checkPart } from './claims.mjs'
import { appDir, buildCss, buildPage, escape, landingFont, legalLinks, readImages } from './pages.mjs'

const COMPUTER = 'A Mac or Linux computer that stays on while Legan works.'
const orHub = (line, on) => `${line}${on.HUB ? ', or Claude Code with a hub' : ''}.`
const agent = on => orHub('Claude Code or Codex, signed in on that computer with your own account', on)
const both = on => orHub('A Mac or Linux computer that stays on, with Claude Code or Codex signed in', on)
const fromOthers = on => `Claude Code for ${on.BOT_THREAD ? 'the conversation, ' : ''}emails, forwarded messages and attached files.`

export const PAGES = {
  task: {
    path: '/office',
    docs: 'https://docs.legan.app/get-started/quickstart',
    shot: { name: 'pages--session-with-document-light.webp', caption: 'A request and its document', alt: 'A chat that asks for a Risks section in a land rights memo. Legan answers that the section is in. The memo is open beside the chat, with its changes marked.', phoneShows: 'end' },
    needs: ({ on }) => [COMPUTER, agent(on), 'Or Grok Build on a Linux computer, for documents and chats in the app.', 'Claude Code for emails, forwarded messages and attached files.'],
    notYet: () => [
      'Read your mailbox or calendar. It sees only what you send or forward.',
      'Open a spreadsheet for editing. It can read the ones you attach.',
      'Share a workspace with a second person.',
      'Work while all your computers are off. New requests wait until one is on.',
      'Make the newest decks with Codex or Grok Build. They need Claude Code.',
    ],
    tasks: [
      {
        title: 'A forwarded email becomes a client memo',
        steps: ['Forward the email to Legan. Open its issue and use the tool “Client memo from an email thread”.', 'Legan writes the memo on your computer, with a list of what to check before you send it.', 'A Word file, in the issue and in the reply to your email.'],
        proof: { issue: 'LEG-447', date: '2026-12-26' },
      },
      {
        title: 'A long file becomes a one-page brief',
        steps: ['Attach the file to a new chat, and ask for one page.', 'The brief opens beside the chat, and the text appears as Legan writes it.', 'A brief you can edit in place and download as a Word file.'],
        proof: null,
      },
      {
        title: 'A report becomes a board deck',
        steps: ['Attach the report, and ask for a deck for your board.', 'The slides appear beside the chat as each one is ready.', 'A PowerPoint file with text, tables and charts you can edit.'],
        proof: null,
      },
    ],
  },
  factory: {
    path: '/factory',
    docs: 'https://docs.legan.app/software-factory',
    shot: { name: 'pages-factory--blueprint-approved-light.webp', caption: 'An approved blueprint', alt: 'Approved plan for hourly invoice reminders, with its requirement and linked work orders.' },
    needs: ({ on }) => [
      COMPUTER,
      orHub('Claude Code for drafting. Builds run with Claude Code or Codex, signed in with your own account', on),
      'A full clone of your Git repository on that computer.',
      'On Linux, two small programs for the sandbox, bubblewrap and socat, so the agent can run your checks. Ubuntu 24.04 needs one more step.',
      'For pull requests, a repository on github.com and GitHub’s command line signed in.',
    ],
    notYet: () => [
      'Merge or deploy. It stops when the pull request is open.',
      'Make mockups.',
      'Share a project with a second person.',
      'Draft with Codex.',
    ],
    tasks: [
      {
        title: 'A requirement becomes an approved blueprint',
        steps: ['Write the requirement, and ask the agent for a blueprint.', 'It suggests one. You create it or reject it.', 'A blueprint you approved, kept as one exact revision to build from.'],
        proof: { issue: 'LEG-447', date: '2026-12-26' },
      },
      {
        title: 'A work order becomes a build',
        steps: ['Mark a work order as ready and select Build.', 'The agent works in its own copy of your repository, on a computer you chose.', 'The changes, with your criteria beside them, ready for your review.'],
        proof: { issue: 'LEG-447', date: '2026-12-26' },
      },
      {
        title: 'A finished build becomes a pull request',
        steps: ['Review the build, accept it and select Deliver.', 'Your computer pushes the branch and opens the pull request.', 'One open pull request on GitHub. You decide whether to merge it.'],
        proof: { issue: 'LEG-447', date: '2026-12-26' },
      },
    ],
  },
  router: {
    path: '/router',
    docs: 'https://docs.legan.app/get-started/connect-your-computer',
    shot: { name: 'pages-router--one-computer-light.webp', caption: 'One computer and two AI accounts', alt: 'Router with the line Ready for work, one computer that is online, and the Claude Code and Codex accounts on it.' },
    needs: ({ on }) => [both(on), 'Or Grok Build on Linux, not in Factory.', `Tailscale on both computers, to build on one with the AI of the other${on.HUB ? ' or to use a hub' : ''}. Building is by invitation for now.`],
    notYet: ({ on }) => [
      on.HUB ? 'Use hubs without Claude Code.' : 'Serve a team. Only you can use your accounts.',
      'Use a Google AI plan.',
      'Move a job to another AI account by itself.',
    ],
    tasks: [
      {
        title: 'Connect a computer',
        steps: ['Run one command on it.', 'Legan checks its AI.', 'Then it takes work.'],
        proof: { issue: 'LEG-447', date: '2026-12-26' },
      },
      {
        title: 'See who did a job, and why',
        steps: ['Open “What happened”.', 'Each job shows its account and computer.', 'It says why Legan used them.'],
        proof: { issue: 'LEG-447', date: '2026-12-26' },
      },
      {
        title: 'See whether two computers can work together',
        steps: ['Open one in Router.', 'It says whether a build there can use the other’s accounts.', 'If not, it says why.'],
        proof: { issue: 'LEG-447', date: '2026-12-26' },
      },
      {
        title: 'Use one hub from a second computer',
        setting: 'HUB',
        steps: ['Turn on a hub on one computer.', 'Let a second computer use it.', 'See the tokens of each.'],
        proof: null,
      },
    ],
  },
  bot: {
    path: '/bot',
    docs: 'https://docs.legan.app/channels/telegram',
    needs: ({ on }) => [both(on), fromOthers(on), 'For Telegram, a bot of your own.'],
    notYet: ({ on }) => [
      on.BOT_THREAD ? 'Think while all your computers are off.' : 'Work while all your computers are off. New requests wait until one is on.',
      'Read your mailbox or calendar.',
      'Answer in Slack, Teams or WhatsApp.',
      'Work in groups.',
    ],
    tasks: [
      {
        title: 'Send work by email',
        steps: ['Email Legan what you need.', 'Your email becomes an issue, and Legan starts on it on your computer.', 'The answer comes back as a reply.'],
        proof: { issue: 'LEG-447', date: '2026-12-26' },
      },
      {
        title: 'Ask what is waiting for you',
        setting: 'BOT_THREAD',
        steps: ['Ask “What is waiting for me?”', 'The answer comes in the conversation.', 'It is the same list as Today.'],
        proof: null,
      },
      {
        title: 'Start work in your own words',
        setting: 'BOT_THREAD',
        steps: ['Say what you want back.', 'A card in the chat shows the work.', 'The file comes when it is done.'],
        proof: null,
      },
    ],
  },
}

export function pathOf(key) {
  if (!Object.hasOwn(PAGES, key)) throw new Error(`The product ${key} has no page. Add it to site/scripts/product-pages.mjs.`)
  return PAGES[key].path
}

export const productImages = [
  ...readImages(['canopy.webp', 'light.webp', 'shade.webp']),
  ...readImages(Object.values(PAGES).flatMap(({ shot }) => shot?.name ?? []), join(appDir, '../docs-site/public/shots')),
]
const productCss = buildCss({ font: landingFont, display: 'optional', styles: ['frame.css', 'home.css', 'product.css'], images: productImages })

const isDay = date => /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(date)) && new Date(date).toISOString().startsWith(date)

function hasRun({ title, proof }) {
  if (proof === null) return false
  if (!/^LEG-\d+$/.test(proof?.issue) || !isDay(proof.date)) throw new Error(`The record of "${title}" needs an issue id and a day, such as { issue: 'LEG-1', date: '2026-12-27' }`)
  return true
}

export const waitingParts = (product, on) => product.parts.filter(part => !on[part.setting]).map(part => escape(checkPart(product, part, on)))

const STEPS = ['Start', 'You see', 'Result']

const stepsHtml = steps => `<ol class="steps" role="list">
        ${steps.map((step, i) => `<li><h4>${STEPS[i]}</h4>${step}</li>`).join('\n        ')}
      </ol>`

const taskHtml = ({ title, steps }, short) => `<article>
      <h3>${title}</h3>
      ${short ? `<p>${steps.join(' ')}</p>` : stepsHtml(steps)}
    </article>`

const tasksHtml = (tasks, short) => tasks.length ? `<section class="jobs${short ? ' jobs--short' : ''} wrap" aria-labelledby="jobs-title">
    <h2 id="jobs-title" class="display-2">From start to finish</h2>
    ${tasks.map(task => taskHtml(task, short)).join('\n    ')}
  </section>` : ''

const shotHtml = ({ name, caption, alt, phoneShows }) => `<figure>
      <figcaption class="caption">${caption} <span>Sample</span></figcaption>
      <button class="blueprint" aria-label="Enlarge the sample" aria-haspopup="dialog">
        <span class="shot${phoneShows === 'end' ? ' shot--end' : ''}"><img src="/${name}" width="2560" height="1600" alt="${alt}"></span>
        <span class="zoom" aria-hidden="true"><svg class="icon" viewBox="0 0 20 20"><circle cx="8" cy="8" r="6"/><path d="M6 8h4M8 6v4m5 5 5 5"/></svg></span>
      </button>
      <dialog aria-label="${caption}, sample">
        <form method="dialog"><button class="button">Close</button></form>
        <div tabindex="0" role="region" aria-label="Full-size sample"><img src="/${name}" loading="lazy" decoding="async" width="2560" height="1600" alt="${alt}"></div>
      </dialog>
    </figure>`

const listHtml = lines => lines.map(line => `<li>${line}</li>`).join('\n        ')

export function productPage(key, { products = PRODUCTS, on = ON_FOR_EVERYONE, pages = PAGES, published, script }) {
  const product = products.find(one => one.key === key)
  if (!product) throw new Error(`The page ${pathOf(key)} is for ${key}, which is not in the product list. Change its key in site/scripts/product-pages.mjs.`)
  const { docs, shot, needs, notYet, tasks } = pages[key]
  const claim = line => checkClaims(product, line, on)
  const shown = tasks.filter(task => hasRun(task) && (!task.setting || on[task.setting]))
  for (const { title, steps } of shown) [title, ...steps].forEach(claim)
  if (shot) [shot.caption, shot.alt].forEach(claim)
  const facts = { on }
  const card = productCard(product, pathOf(key))
  claim(card.lines.join(' '))
  const description = [claim(CHAPTERS[key]?.line ?? lineOf(product, on)), product.note && claim(product.note)].filter(Boolean).join(' ')
  const name = escape(product.name)
  const address = linkOf(product)
  return buildPage('product.html', {
    css: productCss,
    font: landingFont,
    images: productImages,
    values: {
      name,
      stage: escape(product.stage),
      ...shareValues({ ...card, description }),
      parts: waitingParts(product, on).map(part => `<p class="part">${part}</p>`).join('\n        '),
      open: address ? `<a class="button" href="${address}">Open Legan ${name}</a>` : '',
      docs,
      shot: shot ? shotHtml(shot) : '',
      tasks: tasksHtml(shown, product.minor),
      needs: listHtml(needs(facts).filter(Boolean).map(claim)),
      notYet: listHtml(notYet(facts).filter(Boolean)),
      home: published.home ? '/home' : '/',
      login: '/login',
      signup: '/signup',
      script,
      nav: products.map(one => `<a href="${pathOf(one.key)}"${one === product ? ' aria-current="page"' : ''}>${escape(one.name)}</a>\n      `).join(''),
      products: products.map(one => `<a href="${pathOf(one.key)}">${escape(one.name)}</a>`).join('\n      '),
      legal: legalLinks(published),
    },
  })
}

const productCards = PRODUCTS.map(product => ({ key: product.key, card: productCard(product, pathOf(product.key)) }))

export const productFiles = more => productCards.map(({ key, card }) => ({
  card,
  file: `${card.path.slice(1)}.html`,
  path: card.path,
  when: 'products',
  html: published => productPage(key, { ...more, published }),
}))
