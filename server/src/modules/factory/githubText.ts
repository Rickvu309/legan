const JOINER = '\u2060'

const NUMBERED_PAGE = /(?<![\w.-])(https?:\/\/)?([\w.-]*)github\.com(\/[^\s/]+\/[^\s/]+\/(?:issues|pull|pulls|discussions)\/)(?=\d)/gi
const WEB_ADDRESS = /(https?:\/\/[^\s<>()[\]*`]+)/i

const parted = (match: string): string => `${match}${JOINER}`

const words = (text: string): string => text
  .replace(/(?<![A-Za-z0-9])@(?=[A-Za-z0-9])/g, parted)
  .replace(/#(?=\d)/g, parted)
  .replace(/(?<![A-Za-z0-9])GH-(?=\d)/gi, parted)

const address = (text: string): string => text
  .replace(/(?<![A-Za-z0-9/])@(?=[A-Za-z0-9])/g, parted)
  .replace(/(?<![A-Za-z0-9/=])#(?=\d)/g, parted)

function still(whole: string, scheme: string | undefined, host: string, page: string): string {
  if (!scheme) return parted(whole)
  return host === '' || host.toLowerCase() === 'www.' ? `${scheme}redirect.github.com${page}` : whole
}

export const quiet = (text: string): string =>
  text.split(WEB_ADDRESS).map((part, i) => (i % 2 ? address(part) : words(part))).join('').replace(NUMBERED_PAGE, still)

export const cut = (text: string, max: number): string => {
  const letters = Array.from(text)
  return letters.length > max ? `${letters.slice(0, max - 1).join('')}…` : text
}

const HOME_FOLDER = /[A-Za-z]:[\\/]+[Uu]sers[\\/]+[^\\/:*?"<>|\r\n]+[\\/]+|(?:\/home|\/Users|\b[A-Za-z]:[\\/]+[Uu]sers)[\\/]+[^\s\\/`'"”’),;]+[\\/]?|(?<![\w~])~[\w.-]*[\\/]/g

export const withoutHome = (text: string): string => text.replace(HOME_FOLDER, '')

const MAX_TITLE = 200
const SKIPS_CHECKS = /\[(?=(?:skip ci|ci skip|no ci|skip actions|actions skip)\])/gi

export const publicTitle = (title: string): string =>
  quiet(cut(withoutHome(title).replace(/\s+/g, ' ').trim(), MAX_TITLE)).replace(SKIPS_CHECKS, parted)
