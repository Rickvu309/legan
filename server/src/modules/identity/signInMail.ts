import { readFileSync } from 'node:fs'
import type { MailMessage } from '../../platform/index.ts'

const envelope = {
  filename: 'legan-code.png',
  contentType: 'image/png',
  contentId: 'legan-code',
  content: readFileSync(new URL('./legan-code.png', import.meta.url)),
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`)
}

type CodeMail = { to: string; subject: string; lead?: string; code: string; link?: { action: string; url: string }; notes: string[] }

function codeMail({ to, subject, lead, code, link, notes }: CodeMail): MailMessage {
  const title = 'Your Legan code'
  const text = [title, '', ...(lead ? [lead, ''] : []), code, '', ...(link ? [link.action, link.url, ''] : []), ...notes].join('\n')
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
@media screen and (max-width:640px), (pointer:coarse) {
  .legan-code { font-size:42px !important; letter-spacing:5px !important; padding-left:5px !important }
}
</style>
</head>
<body style="margin:0;background:#ffffff">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td align="center" style="padding:32px 20px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:432px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;text-align:center;color:#17181a">
<tr><td align="center" style="padding-bottom:16px">
<img src="cid:${envelope.contentId}" width="138" height="105" alt="" style="display:block;border:0">
</td></tr>
<tr><td align="center">
<h1 style="margin:0 0 11px;font-size:18px;line-height:25px;font-weight:500;letter-spacing:-0.5px">${title}</h1>${lead ? `\n<p style="margin:0 0 11px;font-size:15px;line-height:22px">${escapeHtml(lead)}</p>` : ''}
<span class="legan-code" dir="ltr" style="display:inline-block;font-size:46px;line-height:56px;font-weight:600;letter-spacing:6px;padding-left:6px;font-variant-numeric:tabular-nums;white-space:nowrap;-webkit-user-select:all;user-select:all">${escapeHtml(code)}</span>
</td></tr>
${link ? `<tr><td align="center" style="padding:28px 0">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td align="center" bgcolor="#0e4a2e" style="border-radius:32px">
<a href="${escapeHtml(link.url)}" style="display:block;width:196px;border-radius:32px;color:#ffffff;font-size:15px;line-height:48px;font-weight:500;text-decoration:none">${link.action}</a>
</td></tr></table>
</td></tr>` : '<tr><td style="height:28px"></td></tr>'}
<tr><td align="center" style="padding-top:22px;border-top:1px solid #e6e9e7;color:#626663;font-size:13px;line-height:21px">${notes.map(escapeHtml).join('<br>')}</td></tr>
</table>
</td></tr>
</table>
</body></html>`
  return { to, subject, text, html, attachments: [envelope] }
}

export const signInMail = (to: string, code: string, link: string): MailMessage => codeMail({
  to, code, subject: 'Sign in to Legan', link: { action: 'Sign in with a link', url: link },
  notes: ['Use the code or link once within 10 minutes.', 'Keep it private. Didn’t request this? Ignore this email.'],
})

export const confirmMail = (to: string, code: string): MailMessage => codeMail({
  to, code, subject: 'Confirm it’s you in Legan', lead: 'Use this code to approve a computer in Legan.',
  notes: ['Use it once within 10 minutes, on the page that asked for it.', 'Didn’t ask for this? Someone may be logged in to Legan as you. Don’t share the code, and end the logins you don’t know in Settings, under “Where you’re logged in”.'],
})
