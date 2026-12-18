# Requests by email and Telegram

A person sends a request to `task@in.legan.app` or to their own Telegram bot. Legan makes a work item in Triage, works on it on the connected computer, and replies on the same channel with the result.

## Sub-features

- `email-request` turns a mail from an allowed sender into a Triage item and a run, and mails the result back.
- `email-senders` adds and removes allowed senders.
- `telegram-connect` connects the person's bot with its token and links the chat with "Start in Telegram".
- `telegram-request` turns a message into a Triage item and a run, and sends the result back.

## How to get to it (user POV)

- Settings, Integrations (`/settings/connections`), then the Email or Telegram card.
- Email: `/settings/connections/email` shows the address, "Allowed senders" and "Open Triage".
- Telegram: `/settings/connections/telegram`, textbox "Bot token", button "Connect", then link "Start in Telegram".

## Driving it with verify-legan

Preconditions: a signed-in run with a connected computer. The sign-in address is an allowed sender from the start.

- **Email.** `node ci/verify.mjs drive <run> "go /settings/connections/email" "see task@in.legan.app" "email Weekly stock note = [stand-in:report] Please write a short note on the stock count." "click link ~Open Triage" "see Weekly stock note" "shot email-triage"`. `node ci/verify.mjs records <run> issues title,status` shows the item with status `triage`, and `node ci/verify.mjs mail <run>` lists the reply.
- **Telegram.** `node ci/verify.mjs drive <run> "go /settings/connections/telegram" "fill textbox Bot token = {bot-token}" "click button Connect" "see connected" "telegram-start Start in Telegram" "telegram [stand-in:report] Draft a staff note on the March promotion."`. `node ci/verify.mjs telegram <run>` shows "Linked.", "Got it. Legan is working on this as …", the answer, and the document sent back.

## Gotchas

- The `email` step signs the message the way the site Worker does, with the run's secret. It proves the server's inbound path, not Cloudflare Email Routing.
- `{bot-token}` is the stand-in bot's token. It only works against the run's Telegram stand-in.
- An item from Telegram takes the message as its title, marker included.
- Without a connected computer the item is made but the run waits.
