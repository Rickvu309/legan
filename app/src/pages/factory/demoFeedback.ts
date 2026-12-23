import type { Feedback, FeedbackTheme } from '../../../../shared/index.ts'
import { blocksOfWords } from './feedback/words.ts'

const PROJECT = 'invoices'

const at = (day: number, time = '03:00') => `2027-01-${String(day).padStart(2, '0')}T${time}:00.000Z`

const said = (n: number, day: number, title: string, words: string, kept: Partial<Feedback> = {}): Feedback => ({
  id: `fbk-${n}`, key: `FB-${n}`, project: PROJECT, title, body: blocksOfWords(words), type: 'request', status: 'new', source: 'Email', from: '', receivedAt: at(day), theme: null, quote: null, labels: [], files: [], requirements: [], workOrders: [],
  createdAt: at(day, '03:05'), updatedAt: at(day, '03:05'), ...kept,
})

const theme = (n: number, title: string, brief: string, kept: Partial<FeedbackTheme> = {}): FeedbackTheme => ({
  id: `thm-${n}`, key: `THM-${n}`, project: PROJECT, title, body: blocksOfWords(brief), type: 'request', status: 'new', statusAt: at(5), priority: 'none', assignee: null, labels: [], requirements: [], workOrders: [], createdAt: at(5), updatedAt: at(9), ...kept,
})

export const feedbackData = () => ({
  feedbackThemes: [
    theme(1, 'Clients want a reminder before the due date', 'Clients miss a due date because nothing tells them it is close. They ask for one email a few days before.', { status: 'planned', priority: 'high', assignee: 'mv', requirements: ['rqm-1'], workOrders: ['wor-1'] }),
    theme(2, 'Payments show up late in the portal', 'A paid invoice stays open for hours, so clients pay twice or call.', { type: 'bug', priority: 'urgent', assignee: 'tn' }),
    theme(3, 'Download many invoices at once', 'Accountants download invoices one by one at the end of the month.', { priority: 'low' }),
    theme(4, 'Invoice in Vietnamese', 'Clients asked for the invoice in their own language.', { status: 'done', statusAt: at(8), workOrders: [] }),
  ],
  feedback: [
    said(1, 4, 'A reminder before the invoice is due', 'I always find out the invoice was due after the late fee.\nAn email three days before would have saved me twice this quarter.', { from: 'mai.dang@lotusfoods.example', theme: 'thm-1', quote: 'An email three days before would have saved me twice this quarter.' }),
    said(2, 5, 'Nhắc trước hạn thanh toán', 'Bên tôi có nhiều hóa đơn cùng lúc. Nếu có email nhắc trước ba ngày thì kế toán đỡ phải tự ghi lịch.', { from: 'ke.toan@phuongnam.example', theme: 'thm-1', source: 'Chat' }),
    said(3, 6, 'Paid on Monday, still open on Tuesday', 'We paid on Monday and the portal still said open on Tuesday. My colleague paid it again.', { from: 'j.osei@brightpath.example', type: 'bug', theme: 'thm-2', source: 'Call', quote: 'My colleague paid it again.' }),
    said(4, 7, 'All of December in one file', 'Can I download all of December in one file? I clicked forty times.', { from: 'mai.dang@lotusfoods.example', theme: 'thm-3' }),
    said(5, 9, 'The Vietnamese invoice still has an English footer', 'The invoice is in Vietnamese now, thank you, but the footer is still English.', { from: 'ke.toan@phuongnam.example', type: 'bug', theme: 'thm-4' }),
    said(6, 10, 'Two people should get the invoice', 'Our accountant left and nobody saw the invoice for three weeks. Let us add a second address.', { from: 'lena.vogt@nordlicht.example' }),
    said(7, 11, 'Payment confirmed twice by email', 'I got two emails that say the payment arrived. Did you charge me twice?', { from: 'sam.ruiz@halden.example', type: 'question', source: 'Support' }),
    said(8, 11, 'The portal is much faster now', 'Whatever you changed last week, the portal is much faster now.', { from: 'lena.vogt@nordlicht.example', type: 'praise' }),
    said(9, 12, 'It says open but I already paid', 'It says open but I already paid this morning. The bank shows it left our account.', { from: 'office@tamdao.example', type: 'bug', source: 'Chat' }),
    said(10, 12, 'Can you also do our taxes?', 'Can you also do our taxes?', { from: 'sam.ruiz@halden.example', type: 'other', status: 'dismissed', source: 'Call' }),
  ],
})
