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
