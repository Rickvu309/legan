import type { AttemptPicture, PictureLeft } from '../../../../../shared/index.ts'

const WHY: Record<PictureLeft, string> = {
  missing: 'Legan can’t open the file.',
  not_picture: 'It isn’t a PNG, JPEG, GIF or WebP picture.',
  too_large: 'It is larger than 10 MB.',
  too_many: 'A build takes 20 pictures.',
  agent: 'This agent can’t take pictures from here.',
  runner: 'Legan on that computer is too old for pictures. It updates itself when it is idle.',
  elsewhere: 'The agent ran on the computer with the account, and pictures can’t go there yet.',
}

export const whyNot = (left: PictureLeft): string => WHY[left]

export const notGivenTitle = (pictures: readonly AttemptPicture[]): string | null => {
  const count = pictures.filter(one => one.left).length
  if (!count) return null
  return count === 1 ? 'One picture was not given to the agent' : `${count} pictures were not given to the agent`
}

export function notGivenLines(pictures: readonly AttemptPicture[]): string[] {
  const byWhy = Map.groupBy(pictures.filter(one => one.left), one => one.left!)
  return [...byWhy].map(([left, ones]) => `${ones.map(one => one.where).join(', ')}. ${whyNot(left)}`)
}
