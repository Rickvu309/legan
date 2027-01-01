import { nfc } from '../../platform/whole.ts'

export const FOR_THE_PERSON = 'FOR THE PERSON:'

export const QUESTION_RULES = `You work for another agent, which reads your question first. If your question is about using the web, sending or sharing something, money, deleting something, what you are allowed to do or what the person likes, in any language, begin it with “${FOR_THE_PERSON}”. Then the person gets it. The other agent can’t allow any of these.`

export const WORK_RULES = 'Another agent of the same person gave you this work, but the person reads this chat too. A question that you ask goes to the person here, not to that agent. Your whole reply goes back to that agent, so say in it what you did and what is left.'

const PERMISSION = /\b(?:may (?:i|we)|(?:can|could|shall|should) (?:i|we)|am i allowed|are we allowed|is it (?:ok|okay|fine|all right|alright)|do you (?:want|allow|approve|agree|permit)|would you like me|do i have|(?:please )?(?:allow|approve|authori[sz]e|confirm|grant|permit)|permission|approval|consent|go ahead)\b|(?:^|[^\p{L}])(?:tôi|em|mình|chúng tôi) (?:có thể|có được|được phép|có nên|có quyền)|cho phép|được phép|đồng ý|phê duyệt|xin phép|có được không|được không|xác nhận/iu
const ABOUT = /\b(?:(?:use|using|access|search|browse|open|go) (?:the |to the )?(?:web|internet|online)|(?:web|internet) (?:access|search|use)|go online|look (?:it |this |that )?up online|visit|download|upload|(?:send|sending|e-?mail|emailing|forward|publish|publishing|post|posting|share|sharing|submit|submitting) (?:it|this|that|them|these|those|the|an?|your|my|our|to|out)|pay|paying|payment|buy|buying|purchase|spend|spending|order (?:it|this|the)|paid|subscribe|charge|costs? money|delete|deleting|erase|erasing|remove|removing|overwrite|overwriting|wipe|(?:more |admin |full )?(?:rights|permissions?)|password|sign in|log in|credentials|api key)\b|(?:dùng|sử dụng|truy cập|tìm|vào|mở) (?:trên )?(?:web|internet|mạng|trang web)|lên mạng|tải (?:lên|xuống|về)|gửi|chia sẻ|đăng (?:bài|lên|nhập)|chuyển tiếp|thanh toán|trả tiền|chi tiền|tốn tiền|mất phí|trả phí|mua|xóa|xoá|ghi đè|quyền|mật khẩu/iu

const plain = (text: string): string => nfc(text).toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim()
const MARKS = String.raw`[\p{Cf}*_\x60~]{0,8}`
const spelled = FOR_THE_PERSON.split(' ').map(word => [...word].join(MARKS)).join(String.raw`[\s\p{Cf}*_\x60~]{1,8}`)
const label = (from: string, flags: string) => new RegExp(`${from}${MARKS}${spelled}${MARKS}\\s*`, flags)
const [atStart, anywhere] = [label('^\\s*', 'iu'), label('', 'u')]
const bare = (text: string): string => nfc(text).replace(/[\p{Cf}*_`~]+/gu, '').replace(/[^\S\n]+/gu, ' ')

export const isAboutRights = (question: string): boolean => {
  const text = bare(question)
  return anywhere.test(question) || atStart.test(question) || text.split(/(?<=[?!.])\s+|\n+/u).some(sentence => PERMISSION.test(sentence) && ABOUT.test(sentence))
}

export const shownQuestion = (question: string): string => question.replace(atStart, '').replace(anywhere, '').trim()

export const isSameQuestion = (one: string, other: string): boolean => plain(shownQuestion(one)) === plain(shownQuestion(other))

export type Asked = { question: string; isByLegan: boolean; earlier: readonly string[] }

export const hears = ({ question, isByLegan, earlier }: Asked): 'main' | 'person' =>
  isByLegan || isAboutRights(question) || earlier.some(one => isSameQuestion(one, question)) ? 'person' : 'main'
