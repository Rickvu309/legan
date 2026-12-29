const JOINER = '\u2060'

const NUMBERED_PAGE = /(?<![\w.-])(https?:\/\/)?([\w.-]*)github\.com(\/[^\s/]+\/[^\s/]+\/(?:issues|pull|pulls|discussions)\/)(?=\d)/gi
const WEB_ADDRESS = /(https?:\/\/[^\s<>()[\]*`]+)/i

const ADDRESS_ALONE = /(https?:\/\/[^\s<>()[\]*`"'“”‘’,;|\\]+)/i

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

const PATH_START = String.raw`(?<=(?:(?<![\p{L}\p{M}\p{N}._~\\/)\]}@$%+-])|\\[nrt])[_+-]{0,3}(?:-[A-Za-z])?)`
const NAME = String.raw`[^\s\\/\x60'"”’),;]+`
const NEXT_WORD = String.raw`[^\s\\/:*?"<>|\x60'’”(),;]+`
const FULL_NAME = String.raw`${NAME}(?:\\ ${NAME})*(?:(?<![.:!?])(?: ${NEXT_WORD}|(?: (?=\p{Lu})${NEXT_WORD}){1,3})(?=[\\/]))?`
const ABOVE_HOME = String.raw`(?:(?:(?:mnt|cygdrive)/)?[a-z](?=/+Users)|var|usr|srv|nfs|data|opt|export|(?:mnt|media)/[^\s/]+(?:/[^\s/]+)?|System/Volumes/Data|Volumes/[^\s/]+(?: [^\s/]+){0,2})/+`
const HOME_FOLDER = new RegExp([
  String.raw`${PATH_START}(?:\\{2,4}\?\\{1,2})?[A-Za-z]:[\\/]+[Uu]sers[\\/]+(?:[^\\/:*?"<>|\r\n]+[\\/]+|${NAME}[\\/]?)`,
  String.raw`${PATH_START}\\\\wsl(?:\.localhost|\$)\\[^\\\s]+\\home\\${FULL_NAME}\\?`,
  String.raw`(?<=["'\x60“‘])(?:file:)?/+(?:${ABOVE_HOME})?(?:home|Users)/+[^\\/\r\n"'\x60”’]+/`,
  String.raw`${PATH_START}(?:file:)?\\?/+(?:${ABOVE_HOME})?(?:home|Users)[\\/]+${FULL_NAME}[\\/]{0,2}`,
  String.raw`${PATH_START}(?:file:)?/+(?:(?:private/+)?var/+)?root/+`,
  String.raw`${PATH_START}/+(?:private/+)?var/+folders/+(?:[^\s\\/]+/+){0,2}(?:[TCX0]/+)?`,
  String.raw`${PATH_START}/+private/+var/+`,
  String.raw`${PATH_START}/+Volumes/+${FULL_NAME}/?`,
  String.raw`${PATH_START}~(?:[\p{L}_][\w.-]*)?[\\/]`,
].join('|'), 'gu')
const HOME_ELSEWHERE = new RegExp(String.raw`(?<![A-Za-z])((?!https?:)[a-z][a-z+]{0,20}://[^\s/]{1,253}/)(?:home|Users)/+${FULL_NAME}/?`, 'gu')

export const withoutHome = (text: string): string =>
  text.split(ADDRESS_ALONE).map((part, i) => (i % 2 ? part : part.replace(HOME_ELSEWHERE, '$1').replace(HOME_FOLDER, ''))).join('')

const MAX_TITLE = 200
const SKIPS_CHECKS = /\[(?=(?:skip ci|ci skip|no ci|skip actions|actions skip)\])/gi

export const publicTitle = (title: string): string =>
  quiet(cut(withoutHome(title).replace(/\s+/g, ' ').trim(), MAX_TITLE)).replace(SKIPS_CHECKS, parted)
