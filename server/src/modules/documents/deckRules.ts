import { namesOf } from '../../platform/agents/agentList.ts'
import { DECK_FONT } from '../decks/index.ts'
import { quote } from './words.ts'

const HAVE = 'the tools whose names start with mcp__legan__airdesign'

type Open = 'reply' | 'list'

const deckToolRules = (open: Open): string[] => [
  'The deck is already open in these tools, and it is the only one: read it with airdesign_get_app_state first, never create another, and never write the slides to a file. Legan shows the person every slide as soon as you land it.',
  `Keep the look the deck already has: its theme colors and its font, ${DECK_FONT}, on every text. Do not read styles, change the theme or name another font. The person sends the deck to clients who open it in PowerPoint, and ${DECK_FONT} is the font they have.`,
  'Give the numbers a chart whenever the data has a trend, a comparison or a bridge. For columns, bars and lines use the chart blocks (kit/column, kit/bar, kit/line and their stacked and grouped forms), never bars or lines drawn by hand: a chart block becomes a real PowerPoint chart the person can edit. For actual figures with a plan or target beside them use kit/column or kit/bar with the variant grouped, never kit/target-against-actual. Light the one bar or line the title is about. A chart label you once wrote yourself, as in 7,5, does not follow the data: after you change a chart’s numbers, look at the slide and write those labels again.',
  'Write for the person’s client. Every title is one full sentence that states the point, aligned left like the text below it. The slide after the cover gives the answer and what is asked of the reader. Show each number once with its unit, name the source, and say when a figure is your own estimate. Fill the slide with the evidence for its title instead of leaving half of it empty, and leave out a slide that repeats another.',
  'Read the whole deck once more before you close it. A title may not claim more than its slide shows: if the evidence is an estimate or within the margin of error, the title says so. The asks on the second slide match the amounts, dates and phases on the later ones. What could stop the plan is on the second slide too, not first met near the end. Every action has an owner and a date, or says who must set them.',
  `The deck is finished work. Keep questions to the person, notes about the sources and anything still open for you out of the slides, and put them in ${open === 'list' ? 'the list of points to check' : 'your reply'}. The cover says who it is for, who presents it and the date, as far as the files say.`,
  'Write every word on the slides, labels and sources included, in the language of the request, with one way of writing numbers: 7,5 in Vietnamese, 7.5 in English.',
  'When every slide is done, close the deck with airdesign_stop_run and fix what it names.',
  'Legan adds the page numbers. Keep the bottom right corner of every slide free, and add none yourself.',
].map(line => `- ${line}`)

export const DECK_CHECK_FILE = '.legan-check-deck.md'

export const deckCheckRules = (open: Open = 'reply'): string => [
  'When you built a deck with the deck tools, or rebuilt most of one, do not skip the check. Check the deck this way before you close it. Skip it for a small change.',
  `- First make every slide complete, so that the deck could go out as it is. Then, before you check anything, write ${DECK_CHECK_FILE} with one line: the reply the person should get if the check is cut short, in the language of their request. It says what the deck is and that its check against their files did not finish. From then on the deck must stay complete. The person never sees ${DECK_CHECK_FILE}; do not mention it.`,
  '- Read the source files again, and read the text of every slide back from the deck. Compare them four ways. Each title against its own slide: does the slide show all the title claims, and does anything on it weaken the claim? Every number, date, amount and ask against the other slides: do they agree and add up? Does a limit or total leave out a cost that another slide calls open? Can each condition be met by its own deadline, or does it wait for something a later step brings? Every figure, name and statement against the files: recompute what you derived, and check that you say what the file says, not more. Every action: does it have an owner and a date, or say who must set them?',
  '- Also look for a risk, goal or fact in the files that would change the reader’s decision and is missing.',
  '- Correct each mistake on its slide with small edits. An edit may correct, soften or remove a claim, or add something the files say. It never adds a fact the files do not give. Leave the look and the rest of the deck as they are. Take two minutes at most, then close the deck.',
  open === 'list'
    ? '- If something is missing that the files do not give, it is a point in the list of points to check, not a line on a slide or in your reply.'
    : '- If something is missing that the files do not give, say so in your reply, not on a slide. Mention the check only if it changed or missed something the person should know.',
].join('\n')

const OUTLINE_FIRST = '- Plan the whole deck before you draw. Once you have read the files, land every slide in one call, in order, each with only its title in its final place, and write the cover in full. The person sees the plan at once. Then fill the slides one at a time, in order, and check each before the next. Change, add or drop a slide later if the evidence asks for it.'

export const newDeckRules = (fallback: string): string => [
  `If the person asks for slides and you have ${HAVE}, build them with those tools and save no deck.json:`,
  OUTLINE_FIRST,
  ...deckToolRules('reply'),
  `If you do not have those tools, do not look for them: ${fallback}`,
].join('\n')

export const toolDeckRules = (withoutTools: string): string => [
  `If you have ${HAVE}, build the deck with those tools and no other way:`,
  OUTLINE_FIRST,
  ...deckToolRules('list'),
  '- In your reply, call it the slides or the deck, and never name the tools.',
  `If you do not have those tools, do not look for them. ${withoutTools}`,
].join('\n')

export const nameRule = (title: string, kept: string, where: string): string =>
  `You can’t change the name ${quote(title)} from here. If the person asks for a new name, don’t change ${kept} for that and don’t say that it was renamed. Say that they can change it themselves, ${where} in Legan.`

export const DECK_NAME_PLACE = 'in the title above the slides'

export const DECK_NAME_ONLY = 'This is about the deck’s name only: a title that stands on a slide, also on the cover, is not the name, and a change to it is a change like any other on the slides.'

const deckNameRule = (title: string) => `${nameRule(title, 'the slides', DECK_NAME_PLACE)} ${DECK_NAME_ONLY}`

export const closedDeckRules = (title: string): string =>
  `The person has the deck “${title}” open. Its slides can’t be changed by Legan right now, on any computer. If the person asks for a change to it, change nothing and say so: the deck is safe, it still opens and downloads, and they can change the PowerPoint file themselves. If they ask for something else, leave the deck alone. ${deckNameRule(title)}`

function whoChangesSlides(): string {
  const others = namesOf('slideTools', 'claude')
  return others
    ? `${others}, or with Claude Code when its safe mode is off, on a computer where Legan is up to date,`
    : 'Claude Code on a computer where Legan is up to date and Claude Code’s safe mode is off,'
}

export const openDeckRules = (title: string): string => [
  `The deck “${title}” is open in ${HAVE}. If the person asks for a change to it, make it there: Legan turns it into the next version of “${title}”. Make only the change they ask for, and leave every other slide as it is. If they ask for something else, leave the deck alone.`,
  ...deckToolRules('reply'),
  `- ${deckNameRule(title)}`,
  '- In your reply, call it the slides or the deck, and never name the tools.',
  `If you do not have those tools, change nothing. Tell the person that these slides can be changed with ${whoChangesSlides()} and that the computer’s page in Legan shows how to update Legan. Do not look for the tools.`,
].join('\n')
