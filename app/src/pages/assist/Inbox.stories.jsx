import { expect, waitFor } from 'storybook/test'
import { update } from '../../lib/store.js'
import { page, pageParameters } from '../StoryPage.jsx'

export default {
  title: 'Pages/Inbox',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
}

const notice = (id, extra) => ({ id, issue: 'MKT-1', who: 'legan', kind: 'agent', at: new Date().toISOString(), read: false, archived: false, snoozed: null, ...extra })
const prepend = (...notes) => () => update(s => ({ inbox: [...notes, ...s.inbox] }))

export const Inbox = { ...page('/inbox'), name: 'Notifications' }
export const InboxIssue = { ...page('/inbox/n1'), name: 'Inbox issue' }
export const InboxIssueChat = {
  ...page('/inbox/n-asked', { setup: prepend(notice('n-asked', { session: 'brief', line: 'Legan needs your input' })) }),
  name: 'Inbox issue with a chat',
}
export const InboxIssueOneEvent = { ...page('/inbox/n3'), name: 'Inbox issue with one event' }
export const InboxLongEvent = {
  ...page('/inbox/n-long', { setup: prepend(notice('n-long', {
    who: 'ln', kind: 'mention', line: 'Lan Nguyen mentioned you in a reply on the launch thread',
    body: { text: '@Tuấn could you check whether the second paragraph still promises the Jan 15 date, since the webinar moved to Jan 19 and the customer list was refreshed this morning?' },
  })) }),
  name: 'Inbox long event',
}

export const InboxPhone = {
  ...page('/inbox', { setup: prepend(notice('n-phone-chat', { issue: null, session: 'email', line: 'Legan needs your input' })) }),
  name: 'Inbox at phone width',
}

const rowOf = (doc, text) => [...doc.querySelectorAll('.in-row')].find(row => row.textContent.includes(text))
const shown = el => !!el && el.checkVisibility()
const backOf = doc => [...doc.querySelectorAll('button')].find(b => b.getAttribute('aria-label') === 'Back to inbox' && shown(b))

const atPhone = width => ({
  render: () => <iframe title={'Inbox at ' + width + 'px'} src="iframe.html?id=pages--inbox-phone&viewMode=story" style={{ display: 'block', width, height: 700, border: 0 }} />,
  name: 'Inbox at ' + width + 'px: the list is the page, an item opens full width, Back returns to its row',
  play: async ({ canvasElement }) => {
    const frame = canvasElement.querySelector('iframe')
    const doc = await waitFor(() => {
      const found = frame.contentDocument
      expect(found?.querySelector('.app .panel')).toBeTruthy()
      return found
    }, { timeout: 8000 })
    const list = await waitFor(() => {
      const found = doc.querySelector('[role=listbox][aria-label=Notifications]')
      expect(shown(found), 'the notification list is on the page').toBe(true)
      return found
    }, { timeout: 3000 })
    await expect(shown(doc.querySelector('.in-row .as-unread'))).toBe(true)
    await expect(shown(doc.querySelector('.in-detail-empty'))).toBe(false)
    for (const [text, page] of [['Follow up on invoice', '.in-issue'], ['Draft the Q1 launch email', '.as-sess']]) {
      const row = rowOf(doc, text)
      await expect(shown(row), text).toBe(true)
      row.click()
      const back = await waitFor(() => {
        const found = backOf(doc)
        expect(found, text + ' back').toBeTruthy()
        return found
      })
      await expect(shown(doc.querySelector(page)), text + ' page').toBe(true)
      await expect(shown(list), text + ' list hidden').toBe(false)
      await expect(doc.querySelector(page).getBoundingClientRect().width).toBeGreaterThan(width * 0.8)
      back.click()
      await waitFor(() => expect(shown(list)).toBe(true))
      await waitFor(() => expect(doc.activeElement, text + ' focus').toBe(rowOf(doc, text)))
    }
    rowOf(doc, 'Follow up on invoice').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await waitFor(() => expect(backOf(doc)).toBeTruthy())
  },
})

export const InboxAt320 = atPhone(320)
export const InboxAt390 = atPhone(390)
