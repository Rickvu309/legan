import { DECK_FONT } from '../decks/index.ts'

const HAVE = 'the tools whose names start with mcp__legan__airdesign'

export const DECK_TOOL_RULES = [
  'The deck is already open in these tools, and it is the only one: read it with airdesign_get_app_state first, never create another, and never write the slides to a file. Legan shows the person each slide as soon as you land it, so finish one slide at a time, in order, and check it before the next.',
  `Keep the look the deck already has: its theme colors and its font, ${DECK_FONT}, on every text. Do not read styles, change the theme or name another font. The person sends the deck to clients who open it in PowerPoint, and ${DECK_FONT} is the font they have.`,
  'Give the numbers a chart whenever the data has a trend, a comparison or a bridge. For columns, bars and lines use the chart blocks (kit/column, kit/bar, kit/line and their stacked and grouped forms), never bars or lines drawn by hand: a chart block becomes a real PowerPoint chart the person can edit. Light the one bar or line the title is about.',
  'Write for the person’s client. Every title is one full sentence that states the point, aligned left like the text below it. The slide after the cover gives the answer and what is asked of the reader. Show each number once with its unit, name the source, and say when a figure is your own estimate. Fill the slide with the evidence for its title instead of leaving half of it empty, and leave out a slide that repeats another.',
  'Read the whole deck once more before you close it. A title may not claim more than its slide shows: if the evidence is an estimate or within the margin of error, the title says so. The asks on the second slide match the amounts, dates and phases on the later ones. What could stop the plan is on the second slide too, not first met near the end. Every action has an owner and a date, or says who must set them.',
  'The deck is finished work. Keep questions to the person, notes about the sources and anything still open for you out of the slides, and put them in your reply. The cover says who it is for, who presents it and the date, as far as the files say.',
  'Write every word on the slides, labels and sources included, in the language of the request, with one way of writing numbers: 7,5 in Vietnamese, 7.5 in English.',
  'When every slide is done, close the deck with airdesign_stop_run and fix what it names.',
  'Legan adds the page numbers. Keep the bottom right corner of every slide free, and add none yourself.',
].map(line => `- ${line}`)

export const newDeckRules = (fallback: string): string => [
  `If the person asks for slides and you have ${HAVE}, build them with those tools:`,
  ...DECK_TOOL_RULES,
  `If you do not have those tools, ${fallback}`,
].join('\n')

export const openDeckRules = (title: string): string => [
  `The deck “${title}” is open in ${HAVE}. If the person asks for a change to it, make it there: Legan turns it into the next version of “${title}”. Make only the change they ask for, and leave every other slide as it is. If they ask for something else, leave the deck alone.`,
  ...DECK_TOOL_RULES,
  '- In your reply, call it the slides or the deck, and never name the tools.',
  'If you do not have those tools, change nothing. Tell the person that these slides can be changed with Claude Code on a computer where Legan is up to date, and that the computer’s page in Legan shows how to update it.',
].join('\n')
