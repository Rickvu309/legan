import { join } from 'node:path'
import { lineOf, linkOf, ON_FOR_EVERYONE, PRODUCTS } from '../products.js'
import { CHAPTERS } from './chapters.mjs'
import { checkClaims, checkPart } from './claims.mjs'
import { appDir, buildCss, buildPage, escape, landingFont, legalLinks, readImages } from './pages.mjs'

const COMPUTER = 'A Mac or Linux computer that stays on while Legan works.'
const AGENT = 'Claude Code or Codex, signed in on that computer with your own account.'
const BOTH = 'A Mac or Linux computer that stays on, with Claude Code or Codex signed in.'
const FROM_OTHERS = 'Claude Code for emails, forwarded messages and attached files.'

export const PAGES = {
  task: {
    path: '/office',
    docs: 'https://docs.legan.app/get-started/quickstart',
    shot: { name: 'pages--session-with-document-light.webp', caption: 'A request and its document', alt: 'A chat that asks for a Risks section in a land rights memo. Legan says that the memo is ready and names two missing documents. The memo is open beside the chat.', phoneShows: 'end' },
    needs: () => [COMPUTER, AGENT, FROM_OTHERS],
    notYet: () => [
      'Read your mailbox or calendar. It sees only what you send or forward.',
      'Open a spreadsheet for editing. It can read the ones you attach.',
      'Share a workspace with a second person.',
      'Work while all your computers are off. New requests wait until one is on.',
      'Make the newest decks with Codex. They need Claude Code.',
    ],
    tasks: [
      {
        title: 'A forwarded email becomes a client memo',
        steps: ['Forward the email to Legan, and say that you want a memo.', 'The email becomes an issue. Legan writes the memo on your computer and replies in the same thread.', 'A Word file you can check, edit and send.'],
        proof: null,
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
    needs: () => [
      COMPUTER,
      'Claude Code for drafting. Builds run with Claude Code or Codex, signed in with your own account.',
      'A full clone of your Git repository on that computer.',
      'On Linux, two small programs for the sandbox, bubblewrap and socat, so the agent can run your checks.',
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
        title: 'An idea becomes an approved blueprint',
        steps: ['Tell the agent what the software should do.', 'It suggests a requirement and a blueprint. You accept or reject each change.', 'A blueprint you approved, kept as one exact revision to build from.'],
        proof: null,
      },
      {
        title: 'A work order becomes a build with its checks',
        steps: ['Open a work order and select Build.', 'The agent works in its own copy of your repository, on a computer you chose. Then your checks run.', 'The changes and the result of each check, ready for your review.'],
        proof: null,
      },
      {
        title: 'A finished build becomes a pull request',
        steps: ['Review the build and accept it.', 'Read what the pull request will say, then select Deliver.', 'One open pull request on GitHub. You decide whether to merge it.'],
        proof: null,
      },
    ],
  },
  router: {
    path: '/router',
    docs: 'https://docs.legan.app/get-started/connect-your-computer',
    shot: { name: 'pages-router--one-computer-light.webp', caption: 'One computer and two AI accounts', alt: 'Router with the line Ready for work, one computer that is online, and the Claude Code and Codex accounts on it.' },
    needs: ({ on }) => [BOTH, on.HUB && 'Tailscale on the computer with the hub and on each computer that uses it.'],
    notYet: () => [
      'Serve a team. Only you can use your accounts.',
      'Use a Google AI plan.',
      'Move a job from one AI source to another by itself.',
    ],
    tasks: [
      {
        title: 'Connect a computer',
        steps: ['Run one command on it.', 'Legan checks its AI.', 'Then it takes work.'],
        proof: null,
      },
      {
        title: 'See who did a job, and why',
        steps: ['Open “What happened”.', 'Each job shows its account and computer.', 'It says why Legan used them.'],
        proof: null,
      },
      {
        title: 'See why two computers can’t work together',
        steps: ['Build on one with the AI of the other.', 'Legan names the problem.', 'The fix is beside it.'],
        proof: null,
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
    needs: () => [BOTH, FROM_OTHERS, 'For Telegram, a bot of your own.'],
    notYet: ({ on }) => [
      on.BOT_THREAD ? 'Think while all your computers are off.' : 'Work while all your computers are off. New requests wait until one is on.',
      on.BOT_THREAD && 'Hold a conversation with Codex only.',
      'Read your mailbox or calendar.',
      'Answer in Slack, Teams or WhatsApp.',
      'Work in groups.',
    ],
    tasks: [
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
      {
        title: 'Hear when a build is ready',
        setting: 'BOT_THREAD',
        steps: ['A build finishes.', 'A notice comes in the same conversation.', 'It leads to the review.'],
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
  const name = escape(product.name)
  const address = linkOf(product)
  return buildPage('product.html', {
    css: productCss,
    font: landingFont,
    images: productImages,
    values: {
      name,
      stage: escape(product.stage),
      path: pathOf(key),
      line: escape([claim(CHAPTERS[key]?.line ?? lineOf(product, on)), product.note && claim(product.note)].filter(Boolean).join(' ')),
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

export const productFiles = more => PRODUCTS.map(({ key }) => ({
  file: `${pathOf(key).slice(1)}.html`,
  path: pathOf(key),
  when: 'products',
  html: published => productPage(key, { ...more, published }),
}))
