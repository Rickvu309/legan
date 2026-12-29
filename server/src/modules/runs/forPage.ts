import type { SourceAnswer, TokenWeek } from '../../../../shared/index.ts'
import type { PageAgents } from '../../platform/pageAgents/pageAgents.ts'

const RELOAD = { reason: 'page_outdated', text: 'Reload this page to go on with this work.' }

export const answerForPage = (answer: SourceAnswer, page: PageAgents): SourceAnswer =>
  page.knows(answer.chosen?.agent) ? answer : { chosen: null, waiting: null, refused: { ...RELOAD, machine: null, account: null } }

export const weekForPage = (week: TokenWeek, page: PageAgents): TokenWeek => ({ ...week, rows: week.rows.filter(({ agent }) => page.knows(agent)) })
