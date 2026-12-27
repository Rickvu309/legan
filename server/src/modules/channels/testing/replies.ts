const ASKED = ['Legan has a question about ABC-12 (Client memo):', '', 'I can shorten the history or drop the annex.', '', 'Which one do you want?', '', 'Reply to this message with your answer.']
const LINK = 'https://legan.test/khach-hang/issue/ABC-12'
const FROM = 'Legan &lt;<a href="mailto:task@in.legan.app">task@in.legan.app</a>&gt;'
const WROTE = 'On Tue, Dec 15, 2026 at 1:40 PM Legan <task@in.legan.app> wrote:'

const said = (between: string) => ASKED.map(line => line || '').join(between)
const asPlainQuote = `${WROTE}\n${ASKED.map(line => `> ${line}`).join('\n')}`
const asPlainHead = `From: Legan <task@in.legan.app>\nSent: Tuesday, December 15, 2026 1:40 PM\nTo: An <an@khachhang.vn>\nSubject: Client memo\n\n${ASKED.join('\n')}`

export type Reply = { program: string; form: string; text: string; html: string; own: string }

const reply = (program: string, form: string, own: string, html: string, quote = asPlainQuote): Reply => ({ program, form, own, html, text: `${own}\n\n${quote}` })

const gmailQuote = `<br><div class="gmail_quote gmail_quote_container"><div dir="ltr" class="gmail_attr">On Tue, Dec 15, 2026 at 1:40 PM ${FROM} wrote:<br></div><blockquote class="gmail_quote" style="margin:0px 0px 0px 0.8ex;border-left:1px solid rgb(204,204,204);padding-left:1ex">${said('<br>\r\n')}<br>\r\n<a href="${LINK}" rel="noreferrer" target="_blank">${LINK}</a></blockquote></div>`
const gmailPhoneQuote = `<br><br><div class="gmail_quote gmail_quote_container" dir="auto"><div dir="ltr" class="gmail_attr">On Tue, Dec 15, 2026, 1:40 PM ${FROM} wrote:<br></div><blockquote class="gmail_quote" style="margin:0 0 0 .8ex;border-left:1px #ccc solid;padding-left:1ex">${said('<br>')}</blockquote></div>`
const gmailSignature = (inside: string) => `<br clear="all"><div><br></div><span class="gmail_signature_prefix">-- </span><br><div dir="ltr" class="gmail_signature" data-smartmail="gmail_signature"><div dir="ltr">${inside}</div></div>`

const GMAIL: Reply[] = [
  reply('Gmail, web', 'plain', 'Drop the annex.', `<div dir="ltr">Drop the annex.</div>${gmailQuote}\r\n`),
  reply('Gmail, web', 'no quote', 'Drop the annex.', '<div dir="ltr">Drop the annex.</div>\r\n', ''),
  reply('Gmail, web', 'paragraphs, bold and a list', 'Drop the annex.\n\n   - Keep page 2\n   - Keep page 3', `<div dir="ltr"><div class="gmail_default" style="font-family:arial,helvetica,sans-serif">Drop the <b>annex</b>.</div><div class="gmail_default" style="font-family:arial,helvetica,sans-serif"><ul><li style="margin-left:15px">Keep page 2</li><li style="margin-left:15px">Keep page 3</li></ul></div></div>${gmailQuote}`),
  reply('Gmail, web', 'coloured and marked words', 'Drop the annex.', `<div dir="ltr">Drop the <span style="background-color:rgb(255,255,0)">annex</span><font color="#ff0000" size="4">.</font></div>${gmailQuote}`),
  reply('Gmail, web', 'signature', 'Drop the annex.\n\n-- \nAn Nguyen\nHarbor Studio', `<div dir="ltr">Drop the annex.</div>${gmailSignature('An Nguyen<div>Harbor Studio</div>')}${gmailQuote}`),
  reply('Gmail, web', 'signature with a table and a picture', 'Drop the annex.\n\n-- \nAn Nguyen\nHarbor Studio\n+84 24 5550 1234', `<div dir="ltr">Drop the annex.</div>${gmailSignature('<table cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;color:rgb(34,34,34);font-family:Verdana,sans-serif"><tbody><tr><td valign="top" width="80" style="padding:0px 12px 0px 0px;vertical-align:top"><img src="https://studio.example/logo.png" width="64" height="64" style="width:64px;height:64px;border-radius:50%"></td><td style="padding:0px;border-left:2px solid rgb(17,85,204);padding-left:12px"><b style="font-size:14px;color:rgb(17,85,204)">An Nguyen</b><br><span style="font-size:12px;color:rgb(102,102,102)">Harbor Studio</span><br><span style="font-size:x-small;color:rgb(153,153,153)">+84 24 5550 1234</span></td></tr></tbody></table>')}${gmailQuote}`),
  reply('Gmail, web', 'signature with a picture that fits the page', 'Drop the annex.\n\n-- \nAn Nguyen', `<div dir="ltr">Drop the annex.</div>${gmailSignature('An Nguyen<br><img src="https://studio.example/logo.png" width="200" style="max-width:100%;height:auto">')}${gmailQuote}`),
  reply('Gmail, web', 'pasted from a document', 'Drop the annex.', `<div dir="ltr"><span id="gmail-docs-internal-guid-0a1b2c3d-7fff-1111-2222-333344445555"><p dir="ltr" style="line-height:1.38;margin-top:0pt;margin-bottom:0pt"><span style="font-size:11pt;font-family:Arial,sans-serif;color:rgb(0,0,0);background-color:transparent;font-variant-numeric:normal;font-variant-east-asian:normal;font-variant-alternates:normal;vertical-align:baseline;white-space:pre-wrap">Drop the annex.</span></p></span></div>${gmailQuote}`),
  reply('Gmail, phone', 'plain', 'Drop the annex.', `<div dir="auto">Drop the annex.</div>${gmailPhoneQuote}`),
  reply('Gmail, phone', 'signature', 'Drop the annex.\n\nSent from my phone', `<div dir="auto">Drop the annex.<br><br><div data-smartmail="gmail_signature" dir="auto">Sent from my phone</div></div>${gmailPhoneQuote}`),
  reply('Gmail, phone', 'dark mode', 'Drop the annex.', `<div dir="auto" style="font-size:12.8px">Drop the annex.</div>${gmailPhoneQuote}`),
  reply('Gmail, web', 'dark mode by a browser add-on', 'Drop the annex.', `<div dir="ltr" style="color:rgb(34,34,34);--darkreader-inline-color:#d2cec8" data-darkreader-inline-color="">Drop the annex.</div>${gmailQuote}`),
]

const word = (body: string) => `<html xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns:m="http://schemas.microsoft.com/office/2004/12/omml" xmlns="http://www.w3.org/TR/REC-html40">
<head>
<meta http-equiv="Content-Type" content="text/html; charset=utf-8">
<meta name="Generator" content="Microsoft Word 15 (filtered medium)">
<!--[if !mso]><style>v\\:* {behavior:url(#default#VML);}
o\\:* {behavior:url(#default#VML);}
w\\:* {behavior:url(#default#VML);}
.shape {behavior:url(#default#VML);}
</style><![endif]--><style><!--
/* Font Definitions */
@font-face
	{font-family:"Cambria Math";
	panose-1:2 4 5 3 5 4 6 3 2 4;}
@font-face
	{font-family:Calibri;
	panose-1:2 15 5 2 2 2 4 3 2 4;}
@font-face
	{font-family:Aptos;}
/* Style Definitions */
p.MsoNormal, li.MsoNormal, div.MsoNormal
	{margin:0in;
	font-size:12.0pt;
	font-family:"Aptos",sans-serif;
	mso-ligatures:standardcontextual;
	mso-fareast-language:EN-US;}
a:link, span.MsoHyperlink
	{mso-style-priority:99;
	color:#0563C1;
	text-decoration:underline;}
p.MsoListParagraph, li.MsoListParagraph, div.MsoListParagraph
	{mso-style-priority:34;
	margin-top:0in;
	margin-right:0in;
	margin-bottom:0in;
	margin-left:.5in;
	font-size:12.0pt;
	font-family:"Aptos",sans-serif;}
span.EmailStyle17
	{mso-style-type:personal-compose;
	font-family:"Aptos",sans-serif;
	color:windowtext;}
.MsoChpDefault
	{mso-style-type:export-only;
	font-size:10.0pt;
	mso-ligatures:none;}
@page WordSection1
	{size:8.5in 11.0in;
	margin:1.0in 1.0in 1.0in 1.0in;}
div.WordSection1
	{page:WordSection1;}
/* List Definitions */
@list l0
	{mso-list-id:1234567890;
	mso-list-type:hybrid;
	mso-list-template-ids:-1 67698689 67698691;}
@list l0:level1
	{mso-level-number-format:bullet;
	mso-level-text:\\F0B7;
	mso-level-tab-stop:none;
	mso-level-number-position:left;
	text-indent:-.25in;
	font-family:Symbol;}
ol
	{margin-bottom:0in;}
ul
	{margin-bottom:0in;}
--></style><!--[if gte mso 9]><xml>
<o:shapedefaults v:ext="edit" spidmax="1026" />
</xml><![endif]--><!--[if gte mso 9]><xml>
<o:shapelayout v:ext="edit">
<o:idmap v:ext="edit" data="1" />
</o:shapelayout></xml><![endif]-->
</head>
<body lang="EN-US" link="#0563C1" vlink="#954F72" style="word-wrap:break-word">
<div class="WordSection1">
${body}
<div>
<div style="border:none;border-top:solid #E1E1E1 1.0pt;padding:3.0pt 0in 0in 0in">
<p class="MsoNormal"><b><span style="font-size:11.0pt;font-family:&quot;Calibri&quot;,sans-serif;mso-ligatures:none">From:</span></b><span style="font-size:11.0pt;font-family:&quot;Calibri&quot;,sans-serif;mso-ligatures:none"> Legan &lt;task@in.legan.app&gt; <br>
<b>Sent:</b> Tuesday, December 15, 2026 1:40 PM<br>
<b>To:</b> An &lt;an@khachhang.vn&gt;<br>
<b>Subject:</b> Client memo<o:p></o:p></span></p>
</div>
</div>
<p class="MsoNormal"><o:p>&nbsp;</o:p></p>
${ASKED.map(line => `<p class="MsoPlainText">${line || '<o:p>&nbsp;</o:p>'}<o:p></o:p></p>`).join('\n')}
</div>
</body>
</html>`
const wordLine = (inside: string) => `<p class="MsoNormal"><span style="font-size:11.0pt">${inside}<o:p></o:p></span></p>\n<p class="MsoNormal"><span style="font-size:11.0pt"><o:p>&nbsp;</o:p></span></p>`

const owaHead = '<html>\r\n<head>\r\n<meta http-equiv="Content-Type" content="text/html; charset=utf-8">\r\n<style type="text/css" style="display:none;"> P {margin-top:0;margin-bottom:0;} </style>\r\n</head>\r\n<body dir="ltr">\r\n'
const owaFont = 'font-family: Aptos, Aptos_EmbeddedFont, Aptos_MSFontService, Calibri, Helvetica, sans-serif; font-size: 12pt; color: rgb(0, 0, 0);'
const owaQuote = `<div id="appendonsend"></div>\r\n<hr style="display:inline-block;width:98%" tabindex="-1">\r\n<div id="divRplyFwdMsg" dir="ltr"><font face="Calibri, sans-serif" style="font-size:11pt" color="#000000"><b>From:</b> Legan &lt;task@in.legan.app&gt;<br>\r\n<b>Sent:</b> Tuesday, December 15, 2026 1:40 PM<br>\r\n<b>To:</b> An &lt;an@khachhang.vn&gt;<br>\r\n<b>Subject:</b> Client memo</font>\r\n<div>&nbsp;</div>\r\n</div>\r\n<div class="BodyFragment"><font size="2"><span style="font-size:11pt;">\r\n<div class="PlainText">${said('<br>\r\n')}</div>\r\n</span></font></div>\r\n</body>\r\n</html>`

const OUTLOOK: Reply[] = [
  reply('Outlook, desktop', 'plain', 'Drop the annex.', word(wordLine('Drop the annex.')), asPlainHead),
  reply('Outlook, desktop', 'a list', 'Drop the annex.\n\n  *   Keep page 2', word(`${wordLine('Drop the annex.')}\n<ul style="margin-top:0in" type="disc"><li class="MsoListParagraph" style="margin-left:0in;mso-list:l0 level1 lfo1"><span style="font-size:11.0pt">Keep page 2<o:p></o:p></span></li></ul>`), asPlainHead),
  reply('Outlook, desktop', 'a list in the older form', 'Drop the annex.\n\n·       Keep page 2', word(`${wordLine('Drop the annex.')}\n<p class="MsoListParagraph" style="text-indent:-.25in;mso-list:l0 level1 lfo1"><![if !supportLists]><span style="font-family:Symbol"><span style="mso-list:Ignore">·<span style="font:7.0pt &quot;Times New Roman&quot;">&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; </span></span></span><![endif]>Keep page 2<o:p></o:p></p>`), asPlainHead),
  reply('Outlook, desktop', 'signature', 'Drop the annex.\n\nAn Nguyen\nHarbor Studio', word(`${wordLine('Drop the annex.')}\n<div>\n<p class="MsoNormal"><b><span style="font-size:10.0pt;font-family:&quot;Arial&quot;,sans-serif;color:#1F3864;mso-ligatures:none">An Nguyen<o:p></o:p></span></b></p>\n<p class="MsoNormal"><span style="font-size:9.0pt;font-family:&quot;Arial&quot;,sans-serif;color:#7F7F7F;mso-ligatures:none">Harbor Studio<o:p></o:p></span></p>\n</div>\n<p class="MsoNormal"><o:p>&nbsp;</o:p></p>`), asPlainHead),
  reply('Outlook, desktop', 'signature with a table and a small notice', 'Drop the annex.\n\nAn Nguyen\n\nThis message is meant for its reader only.', word(`${wordLine('Drop the annex.')}\n<table class="MsoNormalTable" border="0" cellspacing="0" cellpadding="0" width="500" style="width:375.0pt;border-collapse:collapse">\n<tbody><tr style="height:15.0pt">\n<td width="100" valign="top" style="width:75.0pt;padding:0in 5.4pt 0in 5.4pt;height:15.0pt"><p class="MsoNormal"><span style="font-size:10.0pt;color:black">An Nguyen<o:p></o:p></span></p></td>\n<td style="border:none;border-left:solid #C00000 1.5pt;background:#F2F2F2;padding:0in 5.4pt 0in 5.4pt;height:15.0pt"><p class="MsoNormal"><o:p>&nbsp;</o:p></p></td></tr></tbody></table>\n<p class="MsoNormal" style="mso-margin-top-alt:auto;mso-margin-bottom-alt:auto;line-height:105%"><span style="font-size:7.5pt;color:#A6A6A6">This message is meant for its reader only.<o:p></o:p></span></p>`), asPlainHead),
  reply('Outlook, desktop', 'dark mode', 'Drop the annex.', word(wordLine('<span style="color:black;mso-themecolor:text1">Drop the annex.</span>')), asPlainHead),
  reply('Outlook, desktop', 'marked words', 'Drop the annex.', word(wordLine('Drop the <span style="background:yellow;mso-highlight:yellow">annex</span>.')), asPlainHead),
  reply('Outlook, desktop', 'signature with a picture', 'Drop the annex.\n\n[Harbor Studio]', word(`${wordLine('Drop the annex.')}\n<p class="MsoNormal"><!--[if gte vml 1]><v:shapetype id="_x0000_t75" coordsize="21600,21600" o:spt="75" o:preferrelative="t" path="m@4@5l@4@11@9@11@9@5xe" filled="f" stroked="f"><v:stroke joinstyle="miter" /><v:formulas><v:f eqn="if lineDrawn pixelLineWidth 0" /></v:formulas><v:path o:extrusionok="f" gradientshapeok="t" o:connecttype="rect" /><o:lock v:ext="edit" aspectratio="t" /></v:shapetype><v:shape id="Picture_x0020_1" o:spid="_x0000_i1025" type="#_x0000_t75" alt="Harbor Studio" style='width:48pt;height:48pt;visibility:visible'><v:imagedata src="cid:image001.png@01DD6D00.12345670" o:title="logo" /></v:shape><![endif]--><![if !vml]><img border="0" width="64" height="64" style="width:.6666in;height:.6666in" id="Picture_x0020_1" src="cid:image001.png@01DD6D00.12345670" alt="Harbor Studio"><![endif]><o:p></o:p></p>`), asPlainHead),
  reply('Outlook, desktop', 'signature with a dark bar', 'Drop the annex.\n\nAn Nguyen', word(`${wordLine('Drop the annex.')}\n<table class="MsoNormalTable" border="0" cellspacing="0" cellpadding="0" style="border-collapse:collapse"><tr><td width="6" style="width:4.5pt;background:#1F3864;padding:0in 0in 0in 0in"><p class="MsoNormal"><o:p>&nbsp;</o:p></p></td><td style="padding:0in 5.4pt 0in 5.4pt"><p class="MsoNormal"><b><span style="font-size:10.0pt;color:#1F3864">An Nguyen<o:p></o:p></span></b></p></td></tr></table>`), asPlainHead),
  reply('Outlook, desktop', 'signature with a small notice in light grey', 'Drop the annex.\n\nThis message is meant for its reader only.', word(`${wordLine('Drop the annex.')}\n<p class="MsoNormal"><span style="font-size:7.0pt;font-family:&quot;Arial&quot;,sans-serif;color:#BFBFBF">This message is meant for its reader only.<o:p></o:p></span></p>`), asPlainHead),
  reply('Outlook, desktop', 'dates with raised letters', 'Drop the 1st, 2nd, 3rd, 4th, 5th and 6th annex.', word(wordLine('Drop the 1<sup>st</sup>, 2<sup>nd</sup>, 3<sup>rd</sup>, 4<sup>th</sup>, 5<sup>th</sup> and 6<sup>th</sup> annex.')), asPlainHead),
  reply('Outlook, web', 'plain', 'Drop the annex.', `${owaHead}<div class="elementToProof" style="${owaFont}">\r\nDrop the annex.</div>\r\n${owaQuote}`, asPlainHead),
  reply('Outlook, web', 'signature', 'Drop the annex.\n\nAn Nguyen\nHarbor Studio', `${owaHead}<div class="elementToProof" style="${owaFont}">\r\nDrop the annex.</div>\r\n<div class="elementToProof" style="${owaFont}"><br>\r\n</div>\r\n<div id="Signature" class="elementToProof">\r\n<div style="font-family: Arial, Helvetica, sans-serif; font-size: 10pt; color: rgb(12, 100, 192);"><b>An Nguyen</b></div>\r\n<p style="margin: 0in; font-family: Calibri, sans-serif; font-size: 11pt;"><span style="font-size: 9pt; color: gray;">Harbor Studio</span></p>\r\n</div>\r\n${owaQuote}`, asPlainHead),
  reply('Outlook, web', 'dark mode', 'Drop the annex.', `${owaHead}<div class="elementToProof" data-ogsc="rgb(0, 0, 0)" data-ogsb="rgb(255, 255, 255)" style="${owaFont} background-color: rgb(255, 255, 255);">\r\nDrop the annex.</div>\r\n${owaQuote}`, asPlainHead),
  reply('Outlook, web', 'pasted words', 'Drop the annex.', `${owaHead}<div style="text-align: left; text-indent: 0px; line-height: 1.38; background-color: rgb(255, 255, 255); margin: 0px 0px 8pt;" class="elementToProof"><span data-olk-copy-source="MessageBody" style="letter-spacing: normal; font-family: &quot;Segoe UI&quot;, sans-serif; font-size: 14px; font-weight: 400; color: rgb(36, 36, 36);">Drop the annex.</span></div>\r\n${owaQuote}`, asPlainHead),
  reply('Outlook, phone', 'signature', 'Drop the annex.\n\nGet Outlook for Android', `${owaHead}<div dir="auto" id="mail-editor-reference-message-container"></div><div style="color: rgb(33, 33, 33); background-color: rgb(255, 255, 255);" dir="auto">Drop the annex.</div>\r\n<div id="ms-outlook-mobile-body-separator-line" data-applydefaultfontstyles="true" style="font-family: Aptos, Calibri; font-size: 12pt;" dir="auto"><br>\r\n</div>\r\n<div id="ms-outlook-mobile-signature" dir="auto">Get <a href="https://aka.ms/mobile">Outlook for Android</a></div>\r\n${owaQuote}`, asPlainHead),
]

const appleQuote = `<div><br><blockquote type="cite"><div>On 15 Dec 2026, at 13:40, Legan &lt;task@in.legan.app&gt; wrote:</div><br class="Apple-interchange-newline"><div><div>${said('<br>')}<br></div></div></blockquote></div>`
const applePhoneQuote = `<div dir="ltr"><br><blockquote type="cite">On 15 Dec 2026, at 13:40, Legan &lt;task@in.legan.app&gt; wrote:<br><br></blockquote></div><blockquote type="cite"><div dir="ltr">﻿<span>${said('</span><br><span>')}</span><br></div></blockquote>`
const mac = (body: string) => `<html aria-label="message body"><head><meta http-equiv="content-type" content="text/html; charset=utf-8"></head><body style="overflow-wrap: break-word; -webkit-nbsp-mode: space; line-break: after-white-space;">${body}</body></html>`
const phone = (body: string) => `<html><head><meta http-equiv="content-type" content="text/html; charset=utf-8"></head><body dir="auto">${body}</body></html>`
const appleWrote = asPlainQuote.replace(WROTE, 'On 15 Dec 2026, at 13:40, Legan <task@in.legan.app> wrote:')

const APPLE: Reply[] = [
  reply('Apple Mail, Mac', 'plain', 'Drop the annex.', mac(`Drop the annex.<br id="lineBreakAtBeginningOfMessage">${appleQuote}`), appleWrote),
  reply('Apple Mail, Mac', 'signature', 'Drop the annex.\n\nAn Nguyen\nHarbor Studio', mac(`Drop the annex.<br id="lineBreakAtBeginningOfMessage"><div>\n<div dir="auto" style="caret-color: rgb(0, 0, 0); color: rgb(0, 0, 0); letter-spacing: normal; text-align: start; text-indent: 0px; text-transform: none; white-space: normal; word-spacing: 0px; -webkit-text-stroke-width: 0px; text-decoration: none; overflow-wrap: break-word; -webkit-nbsp-mode: space; line-break: after-white-space;"><div><br></div><div>An Nguyen</div><div>Harbor Studio</div></div>\n</div>${appleQuote}`), appleWrote),
  reply('Apple Mail, Mac', 'dark mode', 'Drop the annex.', mac(`<span style="caret-color: rgb(0, 0, 0); color: rgba(0, 0, 0, 0.85);">Drop the annex.</span>${appleQuote}`), appleWrote),
  reply('Apple Mail, Mac', 'pasted words', 'Drop the annex.', mac(`<meta charset="UTF-8"><span style="caret-color: rgb(29, 29, 31); color: rgb(29, 29, 31); font-family: &quot;Helvetica Neue&quot;, Arial, sans-serif; font-size: 17px; font-style: normal; font-variant-caps: normal; font-weight: 400; letter-spacing: -0.374px; orphans: auto; text-align: start; text-indent: 0px; text-transform: none; white-space: normal; widows: auto; word-spacing: 0px; -webkit-tap-highlight-color: rgba(0, 0, 0, 0); -webkit-text-size-adjust: auto; -webkit-text-stroke-width: 0px; text-decoration: none; background-color: rgb(255, 255, 255); display: inline !important; float: none;">Drop the annex.</span>${appleQuote}`), appleWrote),
  reply('Apple Mail, Mac', 'signature with a picture', 'Drop the annex.\n\nAn Nguyen', mac(`Drop the annex.<br id="lineBreakAtBeginningOfMessage"><div><div>An Nguyen</div><div><img apple-inline="yes" id="0A1B2C3D-1111-2222-3333-444455556666" width="96" height="40" src="cid:logo@studio.example"></div></div>${appleQuote}`), appleWrote),
  reply('Apple Mail, iPhone', 'plain', 'Drop the annex.', phone(`Drop the annex.<br>${applePhoneQuote}`), appleWrote),
  reply('Apple Mail, iPhone', 'an address in plain brackets', 'Drop the annex.', phone('<div>Drop the annex.</div><div><br>On 15 Dec 2026, at 13:40, Legan <task@in.legan.app> wrote:<br><br></div><blockquote type="cite"><div>Which one do you want?</div></blockquote>'), appleWrote),
  reply('Apple Mail, iPhone', 'signature', 'Drop the annex.\n\nSent from my iPhone', phone(`<div dir="ltr">Drop the annex.<br id="lineBreakAtBeginningOfSignature"><div dir="ltr">Sent from my iPhone</div></div>${applePhoneQuote}`), appleWrote),
  reply('Apple Mail, iPhone', 'dark mode', 'Drop the annex.', `<html><head><meta http-equiv="content-type" content="text/html; charset=utf-8"><meta name="color-scheme" content="light dark"></head><body dir="auto"><div dir="ltr">Drop the annex.</div>${applePhoneQuote}</body></html>`, appleWrote),
]

const birdQuote = `<div class="moz-cite-prefix">On 15.12.2026 13:40, Legan wrote:<br></div>\n<blockquote type="cite" cite="mid:0100-a@email.amazonses.com">\n<pre wrap="" class="moz-quote-pre">${said('\n')}</pre>\n</blockquote>`
const bird = (body: string, attributes = '') => `<!DOCTYPE html>\n<html>\n<head>\n<meta http-equiv="Content-Type" content="text/html; charset=UTF-8">\n</head>\n<body${attributes}>\n${body}\n${birdQuote}\n<br>\n</body>\n</html>`
const birdWrote = asPlainQuote.replace(WROTE, 'On 15.12.2026 13:40, Legan wrote:')

const THUNDERBIRD: Reply[] = [
  reply('Thunderbird', 'plain', 'Drop the annex.', bird('<p>Drop the annex.</p>\n<p><br></p>'), birdWrote),
  reply('Thunderbird', 'with its own colours', 'Drop the annex.', bird('<p>Drop the annex.</p>', ' text="#000000" bgcolor="#FFFFFF"'), birdWrote),
  reply('Thunderbird', 'signature', 'Drop the annex.\n\n-- \nAn Nguyen\nHarbor Studio', bird('<p>Drop the annex.</p>\n<div class="moz-signature">-- <br>\n<pre class="moz-signature" cols="72">An Nguyen\nHarbor Studio</pre>\n</div>'), birdWrote),
  reply('Thunderbird', 'signature as a page', 'Drop the annex.\n\n-- \nAn Nguyen\nHarbor Studio', bird('<p>Drop the annex.</p>\n<div class="moz-signature">-- <br>\n<title></title>\n<p style="font-family: Arial, sans-serif; font-size: 10pt; color: #666666; line-height: 1.4;">An Nguyen<br>\nHarbor Studio</p>\n</div>'), birdWrote),
  reply('Thunderbird', 'dark mode', 'Drop the annex.', bird('<p><font face="Helvetica, Arial, sans-serif">Drop the annex.</font></p>'), birdWrote),
]

export const REPLIES: readonly Reply[] = [...GMAIL, ...OUTLOOK, ...APPLE, ...THUNDERBIRD]
