const sender = 'Legan <memo@post.test>'
const wrapped = sender.replace(' <', '\n<')
const outlook = `From: ${sender}\nSent: Tuesday, December 15, 2026 1:40 PM\nTo: Editor <editor@post.test>\nSubject: Re: Memo`

export const headers = {
  gmail: `On Tue, Dec 15, 2026 at 1:40 PM ${sender} wrote:`,
  gmailWrapped: `On Tue, Dec 15, 2026 at 1:40 PM ${wrapped} wrote:`,
  vietnamese: `Vào Th 3, 15 thg 12, 2026 vào lúc 13:40 ${sender} đã viết:`,
  vietnameseWrapped: `Vào Th 3, 15 thg 12, 2026 vào lúc 13:40 ${wrapped} đã viết:`,
  apple: `On 15 Dec 2026, at 13:40, ${sender} wrote:`,
  german: `Am 15.12.2026 um 13:40 schrieb ${sender}:`,
  french: `Le mar. 15 déc. 2026 à 13:40, ${sender} a écrit :`,
  russian: `вт, 15 дек. 2026 г. в 13:40, ${sender}:`,
  outlook,
  divider: `________________________________\n${outlook}`,
  block: `Từ: ${sender}\nĐã gửi: Thứ Ba, 15 tháng 12, 2026 1:40 CH\nTới: Editor <editor@post.test>\nChủ đề: Re: Memo`,
  original: `-----Original Message-----\n${outlook}`,
  none: '',
}

export const openings = [
  '', 'Use 2026.', 'Use 2026.\n\nAnd drop the annex please.',
  'Hi Legan,\n\n- first point\n- second point: keep it\n\nThanks,\nEditor',
  'Two things:\n1. use 2026\n2. drop the annex', 'Dùng năm 2026.\nCảm ơn, Editor',
  'See below.\n\nSent from my phone', 'As the writer said:\n> keep it short\nI agree with that.',
  '> Which year?\n2026, please.', '> Which year?\n\n2026, please.\n\n> drop the annex\n\nYes, drop.',
  'Note: use the blue one\nFrom: the archive', 'Please do this at 13:40:\nmake a copy',
  'Table\n=====\nrow one\n-----\nrow two', 'Yes\n--\nEditor\nCompany',
]

export const question = [
  'Legan has a question about ABC-12 (Memo):', '',
  'I can shorten the history or drop the annex. Both take the same time.', '',
  '2025', '2026', '', 'Which year?', '', 'Reply to this message with your answer.', '',
  'Open it: https://post.test/memo/ABC-12',
]

export function reply(header: string, sign: string, above: string, inside: string, below: string, gap = '\n\n') {
  const quote = question.map(line => sign + line)
  if (inside) quote.splice(8, 0, '', inside, '')
  const body = header ? header + (above ? '\n' : gap) + quote.join('\n') : quote.join('\n')
  const start = above ? above + gap : header ? '' : gap.slice(1)
  return start + body + (below ? '\n\n' + below : '')
}
