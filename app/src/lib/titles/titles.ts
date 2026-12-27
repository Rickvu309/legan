import { cutText } from '../cutText.ts'

const TITLE_MOST = 500

export const cutTitle = (title: string, ending = ''): string => cutText(title, TITLE_MOST - ending.length) + ending

export const titleTooLong = (title: string, stored?: string, called: 'title' | 'name' = 'title'): string | null =>
  title.trim().length > TITLE_MOST && title.trim() !== stored?.trim() ? `This ${called} is too long to save. The most is ${TITLE_MOST} characters.` : null
