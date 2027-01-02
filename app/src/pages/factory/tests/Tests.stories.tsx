import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { TestAgentRun, TestResult, TestRun } from '../../../../../shared/index.ts'
import { saveDraft } from '../../../lib/drafts.ts'
import { getRoute } from '../../../lib/router.ts'
import { getState, patch, update } from '../../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { access, factoryApi, standIn } from '../api.ts'
import { refusal } from '../demoStore.ts'
import { Criteria } from '../kit/Criteria.tsx'
import { CriterionTests, useCoverage } from './Coverage.tsx'
import { EvidenceFiles, EvidencePicker } from './Evidence.tsx'
import type { EvidenceControl } from './evidence.ts'
import { FoundBy } from './FoundBy.tsx'
import { resultIn, resultsOf } from './model.ts'
import { PickCases } from './PickCases.tsx'
import { Proves } from './Proves.tsx'
import { unsentKey } from './unsent.ts'

const meta = {
  title: 'Pages/Factory tests',
  id: 'pages-factory-tests',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const CASES = '/factory/invoices/tests'
const RUNS = '/factory/invoices/tests/runs'
const LONG = 'Gửi một email nhắc thanh toán cho từng khách hàng trước ngày đến hạn ba ngày, kể cả khách hàng có nhiều hóa đơn trong cùng một tuần và khách hàng dùng tiếng Anh'
const ONE_WORD = 'Donaudampfschifffahrtselektrizitätenhauptbetriebswerkbauunterbeamtengesellschaft'

const now = (run: string, testCase: string) => resultIn(resultsOf(getState().testResults ?? []), run, testCase)
const phone = (story: string): Story => {
  const id = 'pages-factory-tests--' + story
  return { ...inFrame(id, 390, 'Tests on a phone'), play: async ({ canvasElement }) => { await frameReady(canvasElement, id, (found: Document) => found.querySelector('.tst-body')) } }
}

export const Cases: Story = {
  ...page(CASES),
  play: async ({ canvasElement }) => {
    const table = within(await within(canvasElement).findByRole('table', { name: 'Test cases' }))
    await expect(table.getByRole('row', { name: /An invoice paid this morning.*(Ready to t|T)est again/ })).toBeVisible()
    await expect(within(canvasElement).getByText('6 test cases')).toBeVisible()
  },
}

export const CasesOnAPhone: Story = { ...phone('cases') }

export const NoCases: Story = {
  ...page(CASES, { setup: () => update({ testCases: [], testRuns: [], testResults: [] }) }),
  play: async ({ canvasElement }) => { await expect(await within(canvasElement).findByText('No test cases yet')).toBeVisible() },
}

export const SearchWithoutAccents: Story = {
  ...page(CASES),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.type(await canvas.findByRole('searchbox', { name: 'Search test cases' }), 'tieng viet')
    await expect(await canvas.findByText('1 of 6 test cases')).toBeVisible()
  },
}

export const ListKeepsItsView: Story = {
  ...page(CASES),
  name: 'The list keeps its grouping, order and closed groups',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: 'Display and filters' }))
    await userEvent.click(await screen.findByRole('button', { name: /^Sort by/ }))
    await userEvent.click(await screen.findByRole('radio', { name: 'Name' }))
    await userEvent.keyboard('{Escape}{Escape}')
    await userEvent.click(canvas.getByRole('button', { name: /Show which clients pay late/ }))
    await waitFor(() => expect(getState().factoryViews?.testCases?.['invoices']).toMatchObject({ group: 'requirement', sort: 'name', direction: 'asc', closed: ['rqm-2'] }))
    await expect(canvas.queryByRole('row', { name: /The list starts with/ })).toBeNull()
  },
}

export const CaseOverTheList: Story = {
  ...page('/test-case/TC-2'),
  play: async ({ canvasElement }) => {
    const sheet = within(await within(canvasElement).findByRole('region', { name: /^TC-2 / }))
    await expect(sheet.getByRole('button', { name: 'Test again' })).toBeVisible()
    const tag = within(sheet.getByRole('complementary', { name: 'Test case details' })).getByText('Ready to test again')
    await expect(tag.parentElement!.scrollWidth).toBeLessThanOrEqual(tag.parentElement!.clientWidth)
    await expect(sheet.getByRole('textbox', { name: 'Expected result of step 2' })).toHaveValue('No email goes out for this invoice.')
    await expect(within(sheet.getByRole('region', { name: 'Results' })).getAllByRole('link')).toHaveLength(2)
  },
}

export const ArchivedRunKeepsItsResult: Story = {
  ...page('/test-case/TC-1', { setup: () => update(s => ({ testRuns: s.testRuns!.map(one => ({ ...one, archivedAt: one.createdAt })) })) }),
  name: 'A case tested only in archived runs lists those results',
  play: async ({ canvasElement }) => {
    const results = within(await within(canvasElement).findByRole('region', { name: 'Results' }))
    await expect(results.getAllByRole('link').map(one => /, archived/.test(one.textContent!))).toEqual([true, true])
    await expect(results.queryByText('Not tested yet.')).toBeNull()
    await expect(results.getAllByText(/, archived, not counted$/)).toHaveLength(2)
    await expect(within(within(canvasElement).getByRole('complementary', { name: 'Test case details' })).getByText('Untested')).toBeVisible()
  },
}

const editInvoiceText = () => update(s => ({ testCases: s.testCases!.map(one => (one.id === 'tcs-1' ? { ...one, preconditions: 'A client in Da Nang with one unpaid invoice due in three days.' } : one)) }))

export const PassedBeforeTheTextChanged: Story = {
  ...page('/test-case/TC-1', { setup: editInvoiceText }),
  name: 'A pass doesn’t count once the text has changed, and its run keeps it',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const details = within(await canvas.findByRole('complementary', { name: 'Test case details' }))
    await expect(details.getByLabelText('Passed before the text changed')).toBeVisible()
    await expect(within(canvas.getByRole('region', { name: 'Results' })).getAllByText('Passed')).toHaveLength(2)
  },
}

export const PassedBeforeTheTextChangedOnAPhone: Story = { ...phone('passed-before-the-text-changed') }

export const TextChangedInTheList: Story = {
  ...page(CASES, { setup: editInvoiceText }),
  name: 'The list of test cases says that the text changed',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByLabelText('Passed before the text changed')).toBeVisible()
  },
}

export const CriterionChangedAfterAResult: Story = {
  ...page('/test-run/TR-1?case=TC-3', { setup: () => update(s => ({ testResults: s.testResults!.map(one => (one.case === 'tcs-3' ? { ...one, tested: { ...one.tested, criterion: 'No email goes out for an invoice that is paid.' } } : one)) })) }),
  name: 'A run keeps the criterion that was tested',
  play: async ({ canvasElement }) => {
    const sheet = within(await within(canvasElement).findByRole('region', { name: /^TC-3 / }))
    await expect(sheet.getByText('The criterion changed after this result')).toBeVisible()
    await expect(sheet.getByText('It was tested for “No email goes out for an invoice that is paid.”')).toBeVisible()
    await expect(sheet.getByText('Passed')).toBeVisible()
  },
}

export const SecondCriterionChangedAfterAResult: Story = {
  ...page('/test-run/TR-1?case=TC-3', { setup: () => update(s => ({
    testCases: s.testCases!.map(one => (one.id === 'tcs-3' ? { ...one, also: { requirement: 'rqm-1', criterion: 'c2' } } : one)),
    testResults: s.testResults!.map(one => (one.case === 'tcs-3' ? { ...one, tested: { ...one.tested, also: 'A reminder never goes out twice.' } } : one)),
  })) }),
  name: 'A run says when the second criterion changed after the result',
  play: async ({ canvasElement }) => {
    const sheet = within(await within(canvasElement).findByRole('region', { name: /^TC-3 / }))
    await expect(sheet.getByText('The second criterion changed after this result')).toBeVisible()
    await expect(sheet.getByText('It was tested for “A reminder never goes out twice.”')).toBeVisible()
    await expect(sheet.getByText('Passed')).toBeVisible()
  },
}

export const CommentOnACase: Story = {
  ...page('/test-run/TR-2?case=TC-3'),
  name: 'A comment made during a run stays with the test case',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.type(await canvas.findByRole('textbox', { name: 'Leave a comment' }), '12 void invoices are on staging.{Enter}')
    await expect(await canvas.findByText('12 void invoices are on staging.')).toBeVisible()
    await expect(getState().factoryComments?.at(-1)?.on).toEqual({ kind: 'testCase', id: 'tcs-3' })
    await expect(now('trn-2', 'tcs-3')).toBeNull()
  },
}

export const CaseChangedByTwoPeople: Story = {
  ...CaseOverTheList,
  name: 'A test case two people change at once asks which text to keep',
  play: async ({ canvasElement }) => {
    const before = await within(canvasElement).findByRole('textbox', { name: 'Before you start' })
    await userEvent.type(before, ' Use the test account.')
    const shown = getState().testCases!.find(one => `/test-case/${one.key}` === getRoute().path)!
    patch('testCases', shown.id, { preconditions: 'Two invoices are open.' })
    await expect(await within(canvasElement).findByText(/Your text under “Before you start” can’t be saved until you choose/, {}, { timeout: 3000 })).toBeVisible()
  },
}

export const CaseOnAPhone: Story = { ...phone('case-over-the-list') }

export const TwoCriteriaTogether: Story = {
  ...page('/test-case/TC-5', { setup: () => patch('testCases', 'tcs-5', { also: { requirement: 'rqm-1', criterion: 'c2' }, proof: 'command' }) }),
  name: 'A test case can check two criteria, and says how it is proved',
  play: async ({ canvasElement }) => {
    const record = within(await within(canvasElement).findByRole('region', { name: /^TC-5 / }))
    await userEvent.click(record.getByRole('button', { name: /^Together with/ }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Nothing else' }))
    await waitFor(() => expect(getState().testCases!.find(one => one.id === 'tcs-5')).toMatchObject({ also: null }))
    await userEvent.click(record.getByRole('button', { name: /^Proof/ }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'A person' }))
    await waitFor(() => expect(getState().testCases!.find(one => one.id === 'tcs-5')).toMatchObject({ proof: 'person' }))
    patch('testCases', 'tcs-5', { also: { requirement: 'rqm-1', criterion: 'c2' }, proof: 'command' })
    await expect(await record.findByText('A command')).toBeVisible()
  },
}

export const WriteSteps: Story = {
  ...page('/test-case/TC-3'),
  name: 'Enter goes from what to do, to what should happen, to a new step',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('textbox', { name: 'Add a step' }))
    await userEvent.keyboard('Look in the outbox.{Enter}It is empty.{Enter}Ask finance.')
    await waitFor(() => expect(getState().testCases?.find(one => one.key === 'TC-3')?.steps.slice(1).map(one => [one.action, one.expected])).toEqual([['Look in the outbox.', 'It is empty.'], ['Ask finance.', '']]), { timeout: 4000 })
  },
}

export const NewCase: Story = {
  ...page(CASES),
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'New test case' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'New test case' }))
    await userEvent.type(dialog.getByRole('textbox', { name: 'Test case title' }), 'A client on hold gets no reminder')
    await userEvent.click(dialog.getByRole('button', { name: 'Create test case' }))
    await waitFor(() => expect(getState().testCases?.at(-1)?.key).toBe('TC-7'))
  },
}

export const Runs: Story = {
  ...page(RUNS),
  play: async ({ canvasElement }) => { await expect(await within(canvasElement).findByRole('row', { name: /Reminder emails, release 1.*2 of 5/ })).toBeVisible() },
}

export const RunsOnAPhone: Story = { ...phone('runs') }

export const NewRunNeedsACase: Story = {
  ...page(RUNS),
  name: 'A new run asks for at least one test case',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'New test run' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'New test run' }))
    await userEvent.type(dialog.getByRole('textbox', { name: 'Test run title' }), 'Release 2')
    await userEvent.click(dialog.getByRole('button', { name: 'Create test run' }))
    await expect(await dialog.findByText('Choose at least one test case.')).toBeVisible()
    await userEvent.click(dialog.getByRole('checkbox', { name: 'Select all 6' }))
    await userEvent.click(dialog.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(getState().testRuns?.at(-1)?.cases).toHaveLength(6))
  },
}

export const NewRunOfAnAttempt: Story = {
  ...page(RUNS),
  name: 'A new run can say which attempt it tests, and testing the rest again keeps it',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: 'New test run' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'New test run' }))
    await userEvent.type(dialog.getByRole('textbox', { name: 'Test run title' }), 'Before we accept it')
    await userEvent.click(dialog.getByRole('checkbox', { name: 'Select all 6' }))
    await userEvent.click(dialog.getByRole('button', { name: /^Attempt/ }))
    const [first] = (await screen.findAllByRole('menuitemradio')).slice(1)
    await userEvent.click(first!)
    await expect(await dialog.findByRole('button', { name: /^Attempt: WO-\d+ attempt \d+$/ })).toBeVisible()
    await userEvent.click(dialog.getByRole('button', { name: 'Create test run' }))
    await waitFor(() => expect(getState().testRuns?.at(-1)?.attempt).toBeTruthy())
    const { attempt, workOrder } = getState().testRuns!.at(-1)!
    await expect(getState().workAttempts?.find(one => one.id === attempt)?.order).toBe(workOrder)
    await expect(await canvas.findByRole('link', { name: /^WO-\d+ attempt \d+$/ })).toHaveAttribute('href', expect.stringContaining('/review?attempt='))
  },
}

export const NoAttemptToTest: Story = {
  ...page(RUNS, { setup: () => update({ workAttempts: [] }) }),
  name: 'Without an attempt that left a commit, a new run doesn’t ask for one',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'New test run' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'New test run' }))
    await expect(dialog.queryByRole('button', { name: /^Attempt/ })).toBeNull()
  },
}

export const Run: Story = {
  ...page('/test-run/TR-2'),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByRole('button', { name: /Continue testing/ })).toBeVisible()
    await expect(canvas.getByRole('row', { name: /An invoice paid this morning.*(Ready to t|T)est again/ })).toBeVisible()
  },
}

export const RunOnAPhone: Story = { ...phone('run') }

export const RecordByKeyboard: Story = {
  ...page('/test-run/TR-2'),
  name: 'T opens the next test case, 1 passes it and goes on to the one after',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByRole('button', { name: /Continue testing/ })
    await userEvent.keyboard('t')
    await canvas.findByRole('region', { name: /^TC-3 / })
    await userEvent.keyboard('1')
    await canvas.findByRole('region', { name: /^TC-4 / })
    await expect(now('trn-2', 'tcs-3')?.status).toBe('passed')
    await userEvent.keyboard('1')
    await canvas.findByRole('region', { name: /^TC-5 / })
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    await canvas.findByRole('region', { name: /^TC-4 / })
    await expect(now('trn-2', 'tcs-4')).toBeNull()
  },
}

export const FinishARun: Story = {
  ...page('/test-run/TR-2'),
  name: 'Passing everything, the fixed one too, finishes the run',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByRole('button', { name: /Continue testing/ })
    await userEvent.keyboard('t')
    for (const key of ['TC-3', 'TC-4', 'TC-5', 'TC-2']) {
      await canvas.findByRole('region', { name: new RegExp(`^${key} `) })
      await userEvent.keyboard('1')
    }
    await expect(await canvas.findByRole('button', { name: 'End run' })).toBeVisible()
    await expect(canvas.getByText('5 passed')).toBeVisible()
  },
}

export const AFailureNeedsAReason: Story = {
  ...page('/test-run/TR-2?case=TC-3'),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByRole('region', { name: /^TC-3 / })
    await userEvent.keyboard('2')
    await userEvent.click(await canvas.findByRole('button', { name: 'Save as failed' }))
    await expect(await canvas.findByRole('alert')).toBeVisible()
    await expect(canvas.getByRole('textbox', { name: 'What happened instead?' })).toHaveFocus()
    await userEvent.paste('It went out. '.repeat(1600))
    await userEvent.click(canvas.getByRole('button', { name: 'Save as failed' }))
    await waitFor(() => expect(canvas.getByRole('alert')).toHaveTextContent('This is too long to save. The most is 20,000 characters.'))
    await expect(now('trn-2', 'tcs-3')).toBeNull()
  },
}

export const EscapeKeepsTheReason: Story = {
  ...page('/test-run/TR-2?case=TC-3'),
  name: 'Esc leaves the form, and Failed brings the typed reason back',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByRole('region', { name: /^TC-3 / })
    await userEvent.keyboard('2')
    await userEvent.type(await canvas.findByRole('textbox', { name: 'What happened instead?' }), 'It went out.')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(canvas.queryByRole('textbox', { name: 'What happened instead?' })).toBeNull())
    await expect(canvas.getByText(/isn’t saved yet/)).toBeVisible()
    await userEvent.keyboard('2')
    await expect(await canvas.findByRole('textbox', { name: 'What happened instead?' })).toHaveValue('It went out.')
  },
}

export const FromAFailureToAFix: Story = {
  ...page('/test-run/TR-2?case=TC-3'),
  name: 'A failure makes a work order of type fix, linked both ways',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByRole('region', { name: /^TC-3 / })
    await userEvent.keyboard('2')
    await userEvent.type(await canvas.findByRole('textbox', { name: 'What happened instead?' }), 'The email went out.')
    await userEvent.click(canvas.getByRole('button', { name: 'It failed here, step 1' }))
    await userEvent.click(canvas.getByRole('button', { name: 'Save and create a fix' }))
    await waitFor(() => expect(now('trn-2', 'tcs-3')?.workOrder).toBeTruthy())
    const order = getState().workOrders?.find(one => one.id === now('trn-2', 'tcs-3')?.workOrder)
    await expect([order?.type, order?.stage, order?.pins?.requirements.map(pin => pin.id)]).toEqual(['fix', 'draft', ['rqm-1']])
    await userEvent.click(await screen.findByRole('button', { name: 'View' }))
    await expect(await canvas.findByRole('button', { name: 'Mark ready' })).toBeEnabled()
    await expect(JSON.stringify(order?.body)).toContain('The email went out.')
    await expect(order?.body.some(block => block.type === 'ol')).toBe(false)
    await expect(order?.tests).toBeUndefined()
  },
}

export const AFixWithTheSteps: Story = {
  ...page('/test-run/TR-2?case=TC-3'),
  name: 'A fix takes the steps only when they are ticked, and the work order says so',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByRole('region', { name: /^TC-3 / })
    await userEvent.keyboard('2')
    await userEvent.type(await canvas.findByRole('textbox', { name: 'What happened instead?' }), 'The email went out.')
    await userEvent.click(canvas.getByRole('checkbox', { name: 'Include the steps in the fix' }))
    await expect(canvas.getByText('The agent can then write the fix to pass this test.')).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: 'Save and create a fix' }))
    await waitFor(() => expect(now('trn-2', 'tcs-3')?.workOrder).toBeTruthy())
    const order = getState().workOrders?.find(one => one.id === now('trn-2', 'tcs-3')?.workOrder)
    await expect(order?.body.some(block => block.type === 'ol')).toBe(true)
    await userEvent.click(await screen.findByRole('button', { name: 'View' }))
    await expect(await canvas.findByText('Includes the steps of TC-3')).toBeVisible()
  },
}

export const TheBuilderKnewTheSteps: Story = {
  ...page('/test-run/TR-2?case=TC-2', { setup: () => { patch('workOrders', 'wor-25', { tests: { cases: ['tcs-2'], how: 'read' } }); patch('testRuns', 'trn-2', { workOrder: 'wor-25' }) } }),
  name: 'A test case says when the agent that built the work may have seen its steps',
  play: async ({ canvasElement }) => {
    const sheet = within(await within(canvasElement).findByRole('region', { name: /^TC-2 / }))
    await expect(sheet.getByText('The agent that built this may have seen these steps.')).toBeVisible()
  },
}

export const AFixWithNoApprovedBlueprint: Story = {
  ...page('/test-run/TR-2?case=TC-3', { setup: () => update(s => ({ blueprints: s.blueprints!.map(one => ({ ...one, approved: null })) })) }),
  name: 'A fix says when its requirement has no approved blueprint, and links to it',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByRole('region', { name: /^TC-3 / })
    await userEvent.keyboard('2')
    await userEvent.type(await canvas.findByRole('textbox', { name: 'What happened instead?' }), 'The email went out.')
    await userEvent.click(canvas.getByRole('button', { name: 'Save and create a fix' }))
    await userEvent.click(await screen.findByRole('button', { name: 'View' }))
    const next = within(await canvas.findByRole('region', { name: 'Next step' }))
    await expect(next.getByRole('link', { name: 'Approve a blueprint for REQ-1' })).toHaveAttribute('href', expect.stringContaining('/requirement/REQ-1'))
  },
}

export const ReadyToTestAgain: Story = {
  ...page('/test-run/TR-2?case=TC-2'),
  name: 'A delivered fix says ready to test again and leaves the result failed',
  play: async ({ canvasElement }) => {
    const sheet = within(await within(canvasElement).findByRole('region', { name: /^TC-2 / }))
    await expect(sheet.getByText('Ready to test again')).toBeVisible()
    await expect(sheet.getByRole('button', { name: /^Failed/ })).toHaveAttribute('aria-pressed', 'true')
    await expect(sheet.getByRole('button', { name: 'Open reminder-for-paid-invoice.svg' })).toBeVisible()
  },
}

export const AFixWaitsForItsMerge: Story = {
  ...page('/test-run/TR-2?case=TC-2', { setup: () => update(s => ({ workDeliveries: s.workDeliveries!.map(one => one.order === 'wor-25' ? { ...one, pullRequest: { ...one.pullRequest!, state: 'open' } } : one) })) }),
  name: 'A delivered fix names its pull request until it is merged, and the case can still be tested',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const sheet = within(await canvas.findByRole('region', { name: /^TC-2 / }))
    await expect(sheet.getByText('Fix in pull request #124')).toBeVisible()
    await expect(sheet.queryByText('Ready to test again')).toBeNull()
    await expect(sheet.getByRole('button', { name: /^Passed/ })).toBeEnabled()
    await userEvent.keyboard('{Escape}')
    await expect(await canvas.findByRole('row', { name: /An invoice paid this morning.*Fix in #124/ })).toBeVisible()
  },
}

export const AFixThatCameToNothing: Story = {
  ...page('/test-run/TR-2?case=TC-2', { setup: () => patch('workOrders', 'wor-25', { stage: 'canceled' }) }),
  name: 'A canceled fix is named, and the failed test offers a new one',
  play: async ({ canvasElement }) => {
    const sheet = within(await within(canvasElement).findByRole('region', { name: /^TC-2 / }))
    await expect(sheet.getByText(/^WO-25 was canceled, so this test needs a new fix\./)).toBeVisible()
    await userEvent.click(sheet.getByRole('checkbox', { name: 'Include the steps in the fix' }))
    await userEvent.click(sheet.getByRole('button', { name: 'Create a new fix' }))
    await waitFor(() => expect(now('trn-2', 'tcs-2')?.workOrder).not.toBe('wor-25'))
    await expect(getState().workOrders?.find(one => one.id === now('trn-2', 'tcs-2')?.workOrder)?.tests).toEqual({ cases: ['tcs-2'], how: 'included' })
    await waitFor(() => expect(sheet.queryByRole('button', { name: 'Create a new fix' })).toBeNull())
  },
}

const PRINTED = '> client-portal@1.4.0 test\n> node --test reminders/void.test.ts\n\nok 1 - a void invoice gets no reminder\n# pass 1\n# fail 0\n'

const byAgent = (n: number, status: 'passed' | 'failed' | 'blocked', more: Partial<TestResult> = {}, check: Partial<NonNullable<TestResult['agent']>> = {}): TestResult => {
  const { id, title, preconditions, steps } = getState().testCases!.find(one => one.key === `TC-${n}`)!
  return {
    id: `by-agent-${n}`, project: 'invoices', run: 'trn-2', case: id, status, step: null, note: '', files: [], tested: { title, preconditions, steps }, by: 'mv', recordedAt: '2027-01-13T03:00:00.000Z', at: '2027-01-13T03:00:00.000Z',
    agent: { run: 'job', command: 'node --test reminders/void.test.ts', expected: 'One test passes, and the outbox stays empty for the void invoice.', exitCode: status === 'passed' ? 0 : 1, log: PRINTED, durationMs: 2400, ...check }, ...more,
  }
}
const agentRan = (...list: Parameters<typeof byAgent>[]) => () => update(s => ({ testResults: [...s.testResults!, ...list.map(one => byAgent(...one))] }))

export const PassesToConfirm: Story = {
  ...page('/test-run/TR-2', { setup: agentRan([3, 'passed'], [4, 'passed'], [5, 'blocked', { note: 'It took longer than 10 minutes.' }, { exitCode: null }]) }),
  name: 'A pass by the agent waits in the run and counts as untested',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('2 passes to confirm')).toBeVisible()
    const table = within(canvas.getByRole('table', { name: 'Results' }))
    await expect(table.getAllByLabelText('Passed by the agent, not confirmed')).toHaveLength(2)
    await expect(table.getByRole('row', { name: /Running the job twice.*Blocked/ })).toBeVisible()
    await expect(canvas.getByText('3 of 5 done')).toBeVisible()
  },
}

export const ConfirmAPass: Story = {
  ...page('/test-run/TR-2?case=TC-3', { setup: agentRan([3, 'passed']) }),
  name: 'A person reads what the agent ran and what it printed, then confirms the pass',
  play: async ({ canvasElement }) => {
    const sheet = within(await within(canvasElement).findByRole('region', { name: /^TC-3 / }))
    const ran = within(await sheet.findByRole('region', { name: 'Passed by the agent, not confirmed' }))
    await expect(ran.getByText('One test passes, and the outbox stays empty for the void invoice.')).toBeVisible()
    await expect(await ran.findByText(/ok 1 - a void invoice gets no reminder/)).toBeVisible()
    await userEvent.click(ran.getByRole('button', { name: 'Confirm pass' }))
    await waitFor(() => expect(now('trn-2', 'tcs-3')?.confirms).toBe('by-agent-3'))
    await waitFor(() => expect(screen.getByText('TC-3 confirmed')).toBeVisible())
  },
}

export const APassWaits: Story = { ...page('/test-run/TR-2?case=TC-3', { setup: agentRan([3, 'passed']) }), name: 'A pass by the agent, open' }

export const APassWaitsOnAPhone: Story = { ...phone('a-pass-waits') }

export const NothingToReadNothingToConfirm: Story = {
  ...page('/test-run/TR-2?case=TC-3', { setup: agentRan([3, 'passed', {}, { log: 'gone' }]) }),
  name: 'A pass whose output is gone can’t be confirmed',
  play: async ({ canvasElement }) => {
    const sheet = within(await within(canvasElement).findByRole('region', { name: /^TC-3 / }))
    await expect(await sheet.findByText(/You can confirm this pass only when you can read what it printed\./)).toBeVisible()
    await expect(sheet.getByRole('button', { name: 'Confirm pass' })).toBeDisabled()
  },
}

export const APassForOlderText: Story = {
  ...page('/test-run/TR-2?case=TC-3', { setup: () => { agentRan([3, 'passed'])(); patch('testCases', 'tcs-3', { preconditions: 'Two void invoices due in three days.' }) } }),
  name: 'A pass by the agent can’t be confirmed after the test case changed',
  play: async ({ canvasElement }) => {
    const sheet = within(await within(canvasElement).findByRole('region', { name: /^TC-3 / }))
    await expect(await sheet.findByText('TC-3 was edited after this result')).toBeVisible()
    const why = 'The text changed after the agent ran this, so you can’t confirm it. Test it yourself.'
    await expect(sheet.getByText(why)).toBeVisible()
    await expect(sheet.queryByRole('button', { name: 'Confirm pass' })).toBeNull()
    await userEvent.click(sheet.getByRole('button', { name: 'Read what was tested' }))
    await expect(await sheet.findByText('One void invoice due in three days.')).toBeVisible()
    await expect(sheet.getByText(why)).toBeVisible()
    await expect(sheet.queryByRole('button', { name: 'Confirm pass' })).toBeNull()
    await userEvent.click(sheet.getByRole('button', { name: 'Read the newest text' }))
    await expect(await sheet.findByText('Two void invoices due in three days.')).toBeVisible()
  },
}

export const ResultOnAPhone: Story = { ...phone('ready-to-test-again') }

export const EndedRun: Story = {
  ...page('/test-run/TR-1?case=TC-5'),
  name: 'An ended run shows results and offers no buttons to change them',
  play: async ({ canvasElement }) => {
    const sheet = within(await within(canvasElement).findByRole('region', { name: /^TC-5 / }))
    await expect(sheet.getByText('Blocked')).toBeVisible()
    await expect(sheet.queryByRole('group', { name: 'Result' })).toBeNull()
  },
}

const offline = page('/test-run/TR-2?case=TC-3', { beforeEach: () => {
  standIn.reachable = false
  return () => { standIn.reachable = true }
} })

export const NotSentYet: Story = {
  ...offline,
  name: 'Without a connection results are kept, count at once and say that they aren’t sent',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByRole('region', { name: /^TC-3 / })
    await userEvent.keyboard('1')
    await canvas.findByRole('region', { name: /^TC-4 / })
    await userEvent.keyboard('2')
    await userEvent.type(await canvas.findByRole('textbox', { name: 'What happened instead?' }), 'Email vẫn viết bằng tiếng Anh.')
    await waitFor(() => expect(canvas.getByRole('button', { name: 'Add evidence' })).toBeDisabled())
    await userEvent.click(canvas.getByRole('button', { name: 'Save as failed' }))
    await canvas.findByRole('region', { name: /^TC-5 / })
    await userEvent.keyboard('{Escape}')
    await expect(await canvas.findByText('2 results aren’t sent yet')).toBeVisible()
    await expect(canvas.getByRole('row', { name: /Khách hàng dùng tiếng Việt.*Failed.*Not sent yet/ })).toBeVisible()
    await expect(now('trn-2', 'tcs-3')).toBeNull()
    await userEvent.click(canvas.getByRole('row', { name: /Khách hàng dùng tiếng Việt/ }))
    const sheet = within(await canvas.findByRole('region', { name: /^TC-4 / }))
    await expect(sheet.getByText('Not sent yet')).toBeVisible()
  },
}

export const SentOnceReachable: Story = {
  ...offline,
  name: 'Results that waited are sent once Legan can be reached, and the run ends only after that',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByRole('region', { name: /^TC-3 / })
    await userEvent.keyboard('1')
    await canvas.findByRole('region', { name: /^TC-4 / })
    await userEvent.keyboard('{Escape}')
    const end = async () => {
      await userEvent.click(await canvas.findByRole('button', { name: 'More for TR-2' }))
      await userEvent.click(await screen.findByRole('menuitem', { name: 'End run…' }))
    }
    await end()
    await waitFor(() => expect(screen.getAllByText('1 result isn’t sent yet').length).toBeGreaterThan(1))
    await expect(screen.queryByRole('dialog', { name: /^End / })).toBeNull()
    standIn.reachable = true
    await end()
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'End Reminder emails, release 1?' })).toBeVisible())
    await expect(now('trn-2', 'tcs-3')?.status).toBe('passed')
  },
}

const WAITED: TestResult = {
  id: 'waited', project: 'invoices', run: 'trn-1', case: 'tcs-3', status: 'failed', step: 's1', note: 'The email went out for the void invoice as well.', files: [], tested: { title: 'A void invoice gets no reminder', preconditions: '', steps: [] }, after: [], recordedAt: '2027-01-11T04:55:00.000Z',
}

const refused = page('/test-run/TR-1?case=TC-3', { setup: () => saveDraft(unsentKey(WAITED), JSON.stringify({ result: WAITED, refused: { code: 'run_ended', message: 'TR-1 has ended.' } })) })

export const NotRecorded: Story = {
  ...refused,
  name: 'A result that came after its run ended keeps its words and can be recorded or discarded',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const sheet = within(await canvas.findByRole('region', { name: /^TC-3 / }))
    await expect(sheet.getByText('Not recorded: TR-1 has ended')).toBeVisible()
    await expect(sheet.getByText(WAITED.note)).toBeVisible()
    await expect(sheet.getByRole('button', { name: 'Reopen run' })).toBeEnabled()
    await expect(sheet.getByRole('button', { name: 'Discard' })).toBeEnabled()
    await expect(now('trn-1', 'tcs-3')?.status).toBe('passed')
  },
}

export const ReopenAndRecord: Story = {
  ...refused,
  name: 'Reopen run records the result that waited',
  play: async ({ canvasElement }) => {
    const sheet = within(await within(canvasElement).findByRole('region', { name: /^TC-3 / }))
    await userEvent.click(sheet.getByRole('button', { name: 'Reopen run' }))
    await waitFor(() => expect(now('trn-1', 'tcs-3')?.id).toBe('waited'), { timeout: 4000 })
    await waitFor(() => expect(sheet.queryByText(/^Not recorded/)).toBeNull())
  },
}

export const NotRecordedOnAPhone: Story = { ...phone('not-recorded') }

const LOST: TestResult = { ...WAITED, id: 'lost', project: 'gone', run: 'trn-gone', case: 'tcs-gone', recordedAt: '2027-01-11T04:55:00.000Z' }

export const NotRecordedRunGone: Story = {
  ...page(RUNS, { setup: () => saveDraft(unsentKey(LOST), JSON.stringify({ result: LOST, refused: { code: 'not_found', message: 'Nothing is here.' } })) }),
  name: 'A result whose run can’t be opened any more stays in the list of test runs, with its words, until it is discarded',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('Not recorded: you can’t open its test run any more')).toBeVisible()
    await expect(canvas.getByText(LOST.tested.title, { selector: '.tst-lost p' })).toBeVisible()
    await expect(canvas.getByText(LOST.note)).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: 'Discard' }))
    await waitFor(() => expect(canvas.queryByText(/^Not recorded/)).toBeNull())
  },
}

export const UndoStaysInTheHistory: Story = {
  ...page('/test-run/TR-2?case=TC-2'),
  name: 'Undo brings the earlier failure back, and the history shows all of it',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByRole('region', { name: /^TC-2 / })
    await userEvent.keyboard('1')
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    const sheet = within(await canvas.findByRole('region', { name: /^TC-2 / }))
    await waitFor(() => expect(sheet.getByRole('button', { name: /^Failed/ })).toHaveAttribute('aria-pressed', 'true'))
    await expect(await sheet.findByText(/took back the passed result/)).toBeVisible()
    await expect(sheet.getByText(/recorded passed/)).toBeVisible()
    await expect(sheet.getByText(/recorded failed/)).toBeVisible()
  },
}

export const EndWithUntestedCases: Story = {
  ...page('/test-run/TR-2'),
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'More for TR-2' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'End run…' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'End Reminder emails, release 1?' }))
    await waitFor(() => expect(dialog.getByText(/3 test cases have no result/)).toBeVisible())
    await userEvent.click(dialog.getByRole('button', { name: 'End run' }))
    await waitFor(() => expect(getState().testRuns?.find(one => one.key === 'TR-2')?.completedAt).toBeTruthy(), { timeout: 4000 })
  },
}

const newerResult = () => update(s => ({
  testRuns: [...s.testRuns!, { ...s.testRuns!.find(one => one.id === 'trn-2')!, id: 'trn-newer', key: 'TR-90', title: 'A run with a newer result', cases: ['tcs-3', 'tcs-4'] }],
  testResults: [...s.testResults!, ...(['newer_state' as never, 'passed'] as const).map((status, i) => ({ ...s.testResults![0]!, id: `newer-${i}`, run: 'trn-newer', case: `tcs-${i + 3}`, status, workOrder: null }))],
}))

export const UnknownResult: Story = {
  ...page('/test-run/TR-90', { setup: newerResult }),
  name: 'A result this page doesn’t know stays in the list, with the untested cases',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: 'Display and filters' }))
    await userEvent.click(await screen.findByRole('button', { name: /^Group by/ }))
    await userEvent.click(await screen.findByRole('radio', { name: 'Result' }))
    await userEvent.keyboard('{Escape}{Escape}')
    const untested = within(await canvas.findByRole('rowgroup', { name: 'Untested' }))
    await waitFor(() => expect(untested.getByRole('row', { name: /A void invoice gets no reminder.*Untested/ })).toBeVisible())
  },
}

export const LongText: Story = {
  ...page('/test-run/TR-2?case=TC-3', { setup: () => {
    const steps = [{ id: 's1', action: `${LONG} ${ONE_WORD}`, expected: LONG }, { id: 's2', action: ONE_WORD, expected: ONE_WORD }]
    patch('testCases', 'tcs-3', { title: `${LONG} ${ONE_WORD}`, preconditions: `${LONG}\n${ONE_WORD}`, steps })
    patch('testRuns', 'trn-2', { title: `${LONG} ${ONE_WORD}` } satisfies Partial<TestRun>)
    update(s => ({ testResults: [...s.testResults!, { ...s.testResults![0]!, id: 'long', run: 'trn-2', case: 'tcs-3', status: 'failed', step: 's1', note: `${LONG}\n${ONE_WORD}`, files: [{ fileId: 'file_gone', name: `${ONE_WORD}.log`, size: 2_400_000 }], at: '2027-01-13T09:00:00.000Z', recordedAt: '2027-01-13T09:00:00.000Z' }] }))
  } }),
  play: async ({ canvasElement }) => {
    const sheet = await within(canvasElement).findByRole('region', { name: /^TC-3 / })
    await expect(sheet.scrollWidth).toBeLessThanOrEqual(sheet.clientWidth)
  },
}

export const LongTextOnAPhone: Story = { ...phone('long-text') }

function Covered() {
  const requirement = getState().requirements!.find(one => one.key === 'REQ-1')!
  const coverage = useCoverage(requirement)
  return <div style={{ maxWidth: 720, padding: 'var(--space-8)' }}><Criteria value={requirement.criteria} end={one => <CriterionTests requirement={requirement} criterion={one.id} coverage={coverage.get(one.id)} />} /></div>
}

function Found() {
  const order = getState().workOrders!.find(one => one.key === 'WO-25')!
  return <div style={{ maxWidth: 720, padding: 'var(--space-8)' }}><FoundBy order={order} /></div>
}

export const FailedTestsOfAWorkOrder: Story = {
  parameters: { layout: 'fullscreen' },
  render: () => <Found />,
  play: async ({ canvasElement }) => {
    const found = within(within(canvasElement).getByRole('region', { name: 'Failed tests' }))
    await expect(found.getAllByRole('link', { name: /An invoice paid this morning/ })).toHaveLength(2)
    await expect(found.getAllByRole('button', { name: 'Open reminder-for-paid-invoice.svg' })).toHaveLength(2)
  },
}

export const Coverage: Story = {
  parameters: { layout: 'fullscreen' },
  render: () => <Covered />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('button', { name: '2 tests, failed' })).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: '2 tests, failed' }))
    await waitFor(() => expect(screen.getByRole('menuitem', { name: /An invoice paid this morning/ })).toBeVisible())
  },
}

const cutIn = (canvasElement: HTMLElement, column: string) => [...canvasElement.querySelectorAll<HTMLElement>(`[data-column="${column}"] .rt-text, .rt-cell.${column} .rt-text`)].filter(one => one.scrollWidth > one.clientWidth).map(one => one.textContent)

export const NamesTakeTheRoom: Story = {
  ...page(CASES, { setup: () => update(s => ({ testCases: s.testCases!.filter(one => one.key !== 'TC-4') })) }),
  name: 'Test names are read in full, and the other columns take only what they need',
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole('table', { name: 'Test cases' })
    await waitFor(() => expect(cutIn(canvasElement, 'rt-first')).toEqual([]))
  },
}

export const ShortNamesLeaveRoom: Story = {
  ...page(CASES, { setup: () => update(s => ({ testCases: s.testCases!.map((one, n) => ({ ...one, title: `Case ${n + 1}` })) })) }),
  name: 'Short test names leave their room to the criterion',
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole('table', { name: 'Test cases' })
    await waitFor(() => expect(cutIn(canvasElement, 'criterion')).toEqual([]))
  },
}

const PLAN: NonNullable<TestAgentRun['plan']> = [
  { case: 'tcs-3', command: 'node --test reminders/void.test.ts', expected: 'One test passes, and the outbox stays empty for the void invoice.' },
  { case: 'tcs-4', command: 'node --test --test-name-pattern "tiếng Việt" reminders/language.test.ts && node scripts/print-email.ts --client kh-ha-noi --invoice 1042 --format text', expected: 'Email viết bằng tiếng Việt, và số tiền là 24.500.000 ₫.' },
  { case: 'tcs-5', command: '', expected: '', why: 'The repository has no way to run the job twice on one day.' },
]

const RUNS_WITH_AGENT = ['tcs-3', 'tcs-4', 'tcs-5']

const withAgent = (agentRun: Partial<TestAgentRun> | null, more: () => void = () => {}) => () => {
  const before = access.answer
  access.answer = async () => ({ enabled: true, mayTest: true })
  const attempt = getState().workAttempts!.find(one => one.evidence?.head && one.endedAt && getState().workOrders!.some(order => order.id === one.order && order.stage === 'review'))!
  for (const id of RUNS_WITH_AGENT) patch('testCases', id, { proof: 'command' })
  patch('testRuns', 'trn-2', {
    attempt: attempt.id, workOrder: attempt.order,
    ...(agentRun && { agentRun: { run: 'job', state: 'running', machineName: attempt.target.machineName, cases: RUNS_WITH_AGENT, plan: null, reason: null, startedAt: '2027-01-13T02:55:00.000Z', endedAt: null, ...agentRun } }),
  })
  more()
  return () => { access.answer = before }
}
const agentPage = (agentRun: Partial<TestAgentRun> | null, more?: () => void, path = '/test-run/TR-2') => page(path, { setup: withAgent(agentRun, more) })
const ENDED = { endedAt: '2027-01-13T03:05:00.000Z', plan: PLAN }
const saysOfAgent = (agentRun: Partial<TestAgentRun>, name: string, text: RegExp, more?: () => void): Story => ({
  ...agentPage(agentRun, more), name,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText(text)).toBeVisible()
    const over = !!agentRun.endedAt
    if (over) await expect(await canvas.findByRole('button', { name: /^Run with agent \d of 5$/ })).toBeVisible()
    else await expect(canvas.queryByRole('button', { name: /^Run with agent/ })).toBeNull()
    if (over || agentRun.state === 'stopping') await expect(canvas.queryByRole('button', { name: 'Stop' })).toBeNull()
    else await expect(canvas.getByRole('button', { name: 'Stop' })).toBeVisible()
    if (!agentRun.plan) await expect(canvas.queryByRole('button', { name: 'Show commands' })).toBeNull()
  },
})

export const RunWithAgent: Story = {
  ...agentPage(null),
  name: 'Run with agent says how many it takes, starts once, and can be stopped and pressed again',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const button = await canvas.findByRole('button', { name: 'Run with agent 3 of 5' })
    await waitFor(() => expect(button).not.toHaveAttribute('aria-disabled', 'true'))
    await userEvent.dblClick(button)
    await expect(await canvas.findByText(/^The agent is waiting for /)).toBeVisible()
    const first = getState().testRuns!.find(one => one.id === 'trn-2')!.agentRun!
    await expect(first.cases).toEqual(RUNS_WITH_AGENT)
    await expect(canvas.queryByRole('button', { name: /^Run with agent/ })).toBeNull()
    await userEvent.click(canvas.getByRole('button', { name: 'Stop' }))
    await expect(await canvas.findByText(/^The agent was stopped .* after 0 results\.$/)).toBeVisible()
    await userEvent.click(await canvas.findByRole('button', { name: 'Run with agent 3 of 5' }))
    await expect(await canvas.findByText(/^The agent is waiting for /)).toBeVisible()
    await expect(getState().testRuns!.find(one => one.id === 'trn-2')!.agentRun!.run).not.toBe(first.run)
  },
}

export const AgentReady: Story = { ...agentPage(null), name: 'Run with agent, ready' }

export const NobodyMayYet: Story = {
  ...page('/test-run/TR-2', { setup: () => { const restore = withAgent(null)(); access.answer = async () => ({ enabled: true, mayBuild: true }); return restore } }),
  name: 'Without the server’s yes, the attempt shows and the button doesn’t',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByRole('link', { name: /^WO-\d+ attempt \d+$/ })).toBeVisible()
    await expect(canvas.getByRole('button', { name: 'More for TR-2' })).toBeVisible()
    await expect(canvas.queryByRole('button', { name: /^Run with agent/ })).toBeNull()
  },
}

export const AgentCantRunHere: Story = {
  ...agentPage(null, () => update(s => ({ workAttempts: s.workAttempts!.map(one => ({ ...one, target: { ...one.target, machine: 'gone', machineName: 'Studio Mac' } })) }))),
  name: 'Run with agent can be tried again after Legan reports a removed computer',
  play: async ({ canvasElement }) => {
    const found = within(canvasElement)
    const button = await found.findByRole('button', { name: 'Run with agent 3 of 5' })
    await waitFor(() => expect(button).not.toHaveAttribute('aria-disabled', 'true'))
    const calls = factoryApi()
    const before = calls.agentRun
    const message = 'The computer this build ran on was removed from Legan. Build again on another computer, or try again once that computer is connected to your account.'
    calls.agentRun = async () => { throw refusal(409, 'machine_revoked', message) }
    try {
      await userEvent.click(button)
      await expect(await found.findByText(message)).toBeVisible()
      await expect(button).not.toHaveAttribute('aria-disabled', 'true')
    } finally {
      calls.agentRun = before
    }
  },
}

export const AgentWaits = saysOfAgent({ state: 'queued', reason: 'It’s running another build.' }, 'The agent waits for the computer', /^The agent is waiting for .*\. It’s running another build\.$/)

export const AgentChooses = saysOfAgent({ state: 'planning' }, 'The agent makes the list', /^The agent is choosing the commands on /)

export const AgentRuns = saysOfAgent({ plan: PLAN }, 'The agent tests, with one result in', /1 of 3 done\.$/, () => agentRan([3, 'passed'])())

export const AgentStops = saysOfAgent({ state: 'stopping', plan: PLAN }, 'The agent is stopping', /^The agent is stopping\.$/)

export const EndWhileAgentTests: Story = {
  ...agentPage({ plan: PLAN }),
  name: 'End run while the agent tests, and the stop is refused: the run is named, with where to try again',
  play: async ({ canvasElement }) => {
    const calls = factoryApi()
    const before = calls.agentRun
    calls.agentRun = async () => { throw refusal(409, 'busy', 'The computer is busy.') }
    try {
      await userEvent.click(await within(canvasElement).findByRole('button', { name: 'More for TR-2' }))
      await userEvent.click(await screen.findByRole('menuitem', { name: 'End run…' }))
      const dialog = within(await screen.findByRole('dialog', { name: 'End Reminder emails, release 1?' }))
      await userEvent.click(dialog.getByRole('button', { name: 'End run' }))
      await waitFor(() => expect(screen.getByText('Couldn’t stop the agent. The computer is busy. Open TR-2 and try Stop again.')).toBeVisible())
    } finally {
      calls.agentRun = before
    }
  },
}

export const AgentEnded = saysOfAgent({ state: 'ended', ...ENDED }, 'The agent finished', /^The agent finished .* with 3 results\.$/, () => agentRan([3, 'passed'], [4, 'failed'], [5, 'blocked', { note: 'The agent named no command.' }, { command: '', exitCode: null, log: null }])())

export const AgentStopped = saysOfAgent({ state: 'stopped', ...ENDED }, 'The agent was stopped', /^The agent was stopped .* after 1 result\.$/, () => agentRan([3, 'passed'])())

export const AgentStoppedByItself = saysOfAgent({ state: 'stopped', reason: 'Legan lost contact with the computer.', ...ENDED }, 'The agent stopped before it was done', /^The agent stopped .* after 1 result\. Legan lost contact with the computer\.$/, () => agentRan([3, 'passed'])())

export const AgentFailed = saysOfAgent({ state: 'failed', reason: 'The sandbox on this computer didn’t start, and Legan runs no test without it.', endedAt: ENDED.endedAt }, 'The agent couldn’t test', /^The agent couldn’t test\. The sandbox/)

export const AgentRunsOnAPhone: Story = { ...phone('agent-runs') }

export const AgentReadyOnAPhone: Story = { ...phone('agent-ready') }

export const TheListComesFirst: Story = {
  ...agentPage({ plan: PLAN }),
  name: 'The saved commands can be read before anything is printed',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Show commands' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Commands the agent chose' }))
    await waitFor(() => expect(dialog.getByText('node --test reminders/void.test.ts')).toBeVisible())
    await waitFor(() => expect(dialog.getByText('One test passes, and the outbox stays empty for the void invoice.')).toBeVisible())
    await expect(dialog.getByText('The agent chose no command. The repository has no way to run the job twice on one day.')).toBeInTheDocument()
  },
}

export const ACaseBeforeItRuns: Story = {
  ...agentPage({ plan: PLAN }, undefined, '/test-run/TR-2?case=TC-3'),
  name: 'A test case shows the command the agent will run',
  play: async ({ canvasElement }) => {
    const sheet = within(await within(canvasElement).findByRole('region', { name: /^TC-3 / }))
    const planned = within(await sheet.findByRole('region', { name: 'What the agent will run' }))
    await expect(planned.getByText('node --test reminders/void.test.ts')).toBeVisible()
  },
}

const REQUIREMENT = 'Nhắc khách hàng doanh nghiệp và khách hàng cá nhân ba ngày trước khi hóa đơn đến hạn, bằng ngôn ngữ của họ'
const CRITERION = 'Không có email nào được gửi cho hóa đơn đã thanh toán, đã hủy hoặc đang chờ đối chiếu, kể cả khi khách hàng còn hóa đơn khác đến hạn trong cùng một tuần'
const PERSON = 'Nguyễn Hoàng Bảo Trân Alexandra Wolfeschlegelsteinhausen'
const VIDEO = 'quay-man-hinh-nhac-thanh-toan-khach-hang-doanh-nghiep-lan-thu-hai.mp4'
const PHOTO = 'anh-chup-email-nhac-thanh-toan-tren-dien-thoai.heic'
const REFUSED = 'Legan can’t take this kind of file.'

const narrow = (node: React.ReactNode) => <div data-narrow style={{ width: 320, padding: 'var(--space-3)', boxSizing: 'border-box' }}>{node}</div>

const isCut = (el: Element) => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1

export const LongCriterion: Story = {
  render: () => narrow(<Proves requirement={{ key: 'REQ-1', title: REQUIREMENT }} criterion={CRITERION} />),
  name: 'A long requirement and its criterion are read whole at 320 px',
  play: async ({ canvasElement }) => {
    const box = canvasElement.querySelector('[data-narrow]')!.getBoundingClientRect()
    for (const words of [REQUIREMENT, CRITERION]) {
      const text = within(canvasElement).getByText(words)
      await expect(isCut(text), `${words} is whole`).toBe(false)
      await expect(text.getBoundingClientRect().right).toBeLessThanOrEqual(box.right)
    }
  },
}

export const LongCases: Story = {
  render: () => narrow(<PickCases project="invoices" value={[]} onChange={() => {}} />),
  name: 'Long test cases can be told apart while picking them at 320 px',
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByText(/^Khách hàng dùng tiếng Việt/)).toBeVisible()
    const cut = [...canvasElement.querySelectorAll('.tst-pick-title, .tst-pick-group')].filter(isCut)
    await expect(cut.map(one => one.textContent)).toEqual([])
    const list = canvasElement.querySelector('.tst-pick-list')!
    await expect(list.scrollWidth, 'nothing runs out of the list').toBeLessThanOrEqual(list.clientWidth)
  },
}

const failedUpload: EvidenceControl = {
  files: [{ key: 'one', name: PHOTO, state: 'failed', progress: 0, error: REFUSED }],
  uploading: false, failed: true, ready: [], add: () => true, remove: () => {},
}

export const FailedUpload: Story = {
  render: () => narrow(<EvidencePicker evidence={failedUpload} offline={false} />),
  name: 'A file that didn’t upload shows its name above the reason at 320 px',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const row = canvas.getByRole('listitem').getBoundingClientRect()
    await expect(row.right, 'the row stays in its box').toBeLessThanOrEqual(canvasElement.querySelector('[data-narrow]')!.getBoundingClientRect().right)
    await expect(canvas.getByText(REFUSED).getBoundingClientRect().right).toBeLessThanOrEqual(row.right)
    await expect(canvas.getByText(PHOTO).getBoundingClientRect().width, 'the name has room').toBeGreaterThan(160)
    await expect(canvas.getByRole('button', { name: `Remove ${PHOTO}` }).getBoundingClientRect().right).toBeLessThanOrEqual(row.right)
  },
}

export const LongVideoName: Story = {
  render: () => narrow(<EvidenceFiles files={[{ fileId: 'file-video', name: VIDEO, size: 48_000_000 }]} />),
  name: 'A video with a long name still says its size',
  play: async ({ canvasElement }) => {
    const video = within(canvasElement).getByRole('button', { name: `Play ${VIDEO} 45.8 MB` })
    const size = within(video).getByText(/^\d[\d.,]* MB$/).getBoundingClientRect()
    await expect(size.right).toBeLessThanOrEqual(video.getBoundingClientRect().right)
  },
}

const LATE: TestResult = {
  id: 'late', project: 'invoices', run: 'trn-1', case: 'tcs-3', status: 'failed', step: 's1', note: 'The email went out for the void invoice as well.', files: [],
  tested: { title: 'A void invoice gets no reminder', preconditions: '', steps: [] }, after: [], recordedAt: '2027-01-11T04:55:00.000Z',
}

export const EndedByALongName: Story = {
  ...page('/test-run/TR-1', { setup: () => {
    patch('people', 'ln', { name: PERSON })
    patch('testRuns', 'trn-1', { completedBy: 'ln' })
    saveDraft(unsentKey(LATE), JSON.stringify({ result: LATE, refused: { code: 'run_ended', message: 'TR-1 has ended.' } }))
  } }),
  name: 'A run ended by a person with a long name, the page of the next story',
}

export const EndedByALongNameNarrow: Story = {
  ...inFrame('pages-factory-tests--ended-by-a-long-name', 360, 'Test run at 360 px'),
  name: 'An ended run says who ended it and how many results weren’t recorded at 360 px',
  play: async ({ canvasElement }) => {
    const { doc, win } = await frameReady(canvasElement, 'pages-factory-tests--ended-by-a-long-name', found => found.querySelector('.tst-run-facts a[href*="TC-3"]'))
    const facts = within(doc.querySelector<HTMLElement>('.tst-run-facts')!)
    const ended = facts.getByText(new RegExp(`${PERSON}$`))
    await expect(ended.getBoundingClientRect().right).toBeLessThanOrEqual(360)
    const lost = facts.getByRole('link', { name: '1 result wasn’t recorded' })
    await expect(win.getComputedStyle(lost).textDecorationLine, 'it looks like a link').toBe('underline')
    await expect(win.getComputedStyle(lost).color, 'it stands out from the text beside it').not.toBe(win.getComputedStyle(ended).color)
  },
}

const LONG_RUN_TITLE = LONG + ' ' + ONE_WORD

export const LongRunTitle: Story = {
  ...page('/test-run/TR-2', { setup: () => patch('testRuns', 'trn-2', { title: LONG_RUN_TITLE }) }),
  name: 'A test run with a long title',
}

export const LongRunTitleOnAPhone: Story = {
  ...inFrame('pages-factory-tests--long-run-title', 390, 'Test run at 390 px'),
  name: 'Results stay visible while editing a long run title on a phone',
  play: async ({ canvasElement }) => {
    const { doc, win } = await frameReady(canvasElement, 'pages-factory-tests--long-run-title', found => found.querySelector('.rt-row'))
    const title = within(doc.body).getByRole<HTMLTextAreaElement>('textbox', { name: 'Test run title' })
    const user = userEvent.setup({ document: doc })
    await user.click(title)
    title.setSelectionRange(title.value.length, title.value.length)
    await user.keyboard('!')
    await expect(title).toHaveValue(LONG_RUN_TITLE + '!')
    await expect(title.clientHeight).toBeLessThanOrEqual(Math.ceil(5 * parseFloat(win.getComputedStyle(title).lineHeight)))
    await expect(title.scrollHeight).toBeGreaterThan(title.clientHeight)
    const row = within(doc.body).getByRole('table', { name: 'Results' }).querySelector('.rt-row')!
    await expect(row).toBeVisible()
    await expect(row.getBoundingClientRect().bottom).toBeLessThanOrEqual(win.innerHeight)
  },
}
