import { useLayoutEffect } from 'react'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { page } from '../StoryPage.jsx'
import { update } from '../../lib/store.js'
import { demo, demoState, startPairing, completePairing, saveGuideline } from './model.js'
import { confirmDisconnect } from './Computer.jsx'
import { openUpload, SAMPLES } from './Templates.jsx'
import { getState } from '../../lib/store.js'
import feature from './feature.json'
import { actions } from '../../shell/actions.js'
import { navigate } from '../../lib/router.js'

export default {
  title: 'Pages/Features/Setup',
  id: 'pages-feature-setup',
  tags: ['!autodocs'],
  parameters: { layout: 'fullscreen', controls: { disable: true }, actions: { disable: true } },
}

// Browsing Storybook skips play tests, so every state a reviewer should see comes from a preset.
// StoryPage resets the workspace while it renders. A layout effect runs after that, so the preset wins.
function Preset({ apply, children }) {
  useLayoutEffect(() => { apply?.() }, [])
  return children
}
const story = (path, { apply, arrive = true, ...opts } = {}) => {
  const base = page(path, opts)
  return {
    render: () => {
      demo.autoArrive = arrive
      demo.arrivalMs = 4000
      return <Preset apply={apply}>{base.render()}</Preset>
    },
  }
}
const setSetup = fn => update(s => ({ betaSetup: { ...s.betaSetup, ...fn(s.betaSetup) } }))
const onboardAt = (step, workType = 'law') => () => setSetup(b => ({ onboarding: { ...b.onboarding, step, workType } }))
const pairOnline = () => { startPairing(); completePairing() }

/* ---------- Overview ---------- */

export const Page = {
  ...story(feature.to),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByRole('heading', { name: 'Setup', level: 1 })
    await userEvent.click(c.getByRole('button', { name: /Type of work/ }))
    await userEvent.click(await screen.findByRole('menuitemcheckbox', { name: /Investment/ }))
    await expect(c.getByRole('button', { name: /Type of work/ })).toHaveTextContent('Investment')
  },
}

export const Fresh = {
  ...story(feature.to, { fresh: true }),
  name: 'Fresh workspace',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByRole('heading', { name: 'Get started' })
    await expect(c.getByText('0 of 5 done')).toBeVisible()
    await expect(c.getByRole('link', { name: /Hand Legan a first task, to do/ })).toHaveAttribute('href', '#/beta/start')
    await expect(c.getByRole('link', { name: /Computer.*Not connected/ })).toBeVisible()
  },
}

export const GetStartedTicks = {
  ...story(feature.to, { fresh: true, apply: () => { pairOnline(); actions.createProject({ name: 'Thẩm định pháp lý Dự án Sunrise' }) } }),
  name: 'Get started ticks itself',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByText('2 of 5 done')
    await expect(c.getByRole('link', { name: /Connect your computer, done/ })).toBeVisible()
    await expect(c.getByRole('link', { name: /Create a project, done/ })).toBeVisible()
    await expect(c.getByRole('link', { name: /Hand Legan a first task, to do/ })).toHaveTextContent('Next')
  },
}

export const ResumeGuide = {
  ...story(feature.to, { fresh: true, apply: onboardAt('first-task') }),
  name: 'Resume the start guide',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByRole('link', { name: /Start guide/ })).toHaveTextContent('Step 3 of 3')
    await userEvent.click(c.getByRole('link', { name: /Hand Legan a first task/ }))
    await c.findByRole('heading', { name: 'What should Legan do first?' })
  },
}

export const OverviewNeedsAttention = {
  ...story(feature.to, { apply: () => demoState('codex_sandbox') }),
  name: 'Overview, Codex needs attention',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByText('Codex can’t write files on Quân’s ThinkPad')
    await expect(c.getByText(/Claude Code still works/)).toBeVisible()
    await expect(c.getByText('Claude Code 2.1.4')).toBeVisible()
  },
}

/* ---------- Computer ---------- */

export const Computer = {
  ...story('/beta/setup/computer'),
  name: 'Computer online',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByRole('heading', { name: 'Quân’s MacBook Pro' })
    await expect(c.getByText('Version 2.1.4')).toBeVisible()
    await expect(c.getByText('Version 0.71.0')).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: /^Claude Code model: Claude Opus/ }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: /^Claude Sonnet/ }))
    await expect(c.getByRole('button', { name: /^Claude Code model:/ })).toHaveTextContent('Claude Sonnet')
    await screen.findByText('Claude Code tasks use Claude Sonnet')
    await userEvent.click(c.getByRole('button', { name: /^Default agent: Claude Code/ }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: /^Codex/ }))
    await expect(c.getByRole('button', { name: /^Default agent:/ })).toHaveTextContent('Codex')
    await screen.findByText('New tasks use Codex')
  },
}

export const ComputerNotConnected = {
  ...story('/beta/setup/computer', { fresh: true }),
  name: 'Computer not connected',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByRole('button', { name: 'Connect computer' })
    await expect(c.queryByText('Recent runs')).toBeNull()
  },
}

export const ComputerPairing = {
  ...story('/beta/setup/computer', { fresh: true, arrive: false, apply: startPairing }),
  name: 'Computer pairing',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByText('Waiting for your computer…')
    await expect(c.getByText(/npx legan-worker connect [A-Z0-9]{4}-\d{4}/)).toBeVisible()
    await expect(c.getByText('Waiting for your computer…')).toBeVisible()
  },
}

export const PairComputer = {
  ...story('/beta/setup/computer', { fresh: true, arrive: false }),
  name: 'Pair a computer',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Connect computer' }))
    await userEvent.click(c.getByRole('button', { name: 'Cancel' }))
    await c.findByRole('button', { name: 'Connect computer' })
    await userEvent.click(c.getByRole('button', { name: 'Connect computer' }))
    await userEvent.click(c.getByRole('button', { name: 'Simulate connection' }))
    await c.findByRole('heading', { name: 'Quân’s MacBook Pro' })
    await expect(c.getByText(/Legan worker 0\.4\.2/)).toBeVisible()
    await expect(c.getByText('Version 2.1.4')).toBeVisible()
    await expect(c.getByText('Version 0.71.0')).toBeVisible()
  },
}

export const PairingArrives = {
  ...story('/beta/setup/computer', { fresh: true }),
  name: 'Pairing completes on its own',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Connect computer' }))
    await c.findByRole('heading', { name: 'Quân’s MacBook Pro' }, { timeout: 8000 })
  },
}

export const ComputerOffline = {
  ...story('/beta/setup/computer', { apply: () => demoState('offline') }),
  name: 'Computer offline',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByText(/Last seen today at 07:42/)
    await expect(c.getByText('npx legan-worker start')).toBeVisible()
  },
}

export const ComputerCliMissing = {
  ...story('/beta/setup/computer', { apply: () => demoState('cli_missing') }),
  name: 'Computer error, no agent found',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByText('Claude Code not found')
    await expect(c.getByText('Codex not found')).toBeVisible()
    await expect(c.getByText(/Can’t run Claude Code tasks/)).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: 'Check Claude Code again' }))
    await c.findByText(/Legan worker 0\.4\.2/, {}, { timeout: 4000 })
    await expect(c.getByText('Codex not found')).toBeVisible()
  },
}

export const ComputerVersionOld = {
  ...story('/beta/setup/computer', { apply: () => demoState('version_old') }),
  name: 'Computer error, version too old',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByText('Claude Code 1.0.88 is too old')
    await expect(c.getByText('npm install -g @anthropic-ai/claude-code@latest')).toBeVisible()
    await expect(c.getByText(/Codex still works/)).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: 'Use Codex for new tasks' }))
    await expect(c.getByRole('button', { name: /^Default agent:/ })).toHaveTextContent('Codex')
  },
}

export const ComputerCodexSandbox = {
  ...story('/beta/setup/computer', { apply: () => demoState('codex_sandbox') }),
  name: 'Computer error, Codex sandbox blocked',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const issue = await c.findByRole('group', { name: 'Codex can’t write files on this computer' })
    const box = within(issue)
    await expect(box.getByText('sudo apt install bubblewrap')).toBeVisible()
    await expect(box.getByText('Allow bubblewrap in AppArmor')).toBeVisible()
    await expect(box.getByText(/Claude Code still works/)).toBeVisible()
    await expect(c.queryByText(/turn off|disable/i)).toBeNull()
    await expect(c.getByText(/Legan worker 0\.4\.2/)).toBeVisible()
    await userEvent.click(box.getByRole('button', { name: 'Check Codex again' }))
    await screen.findByText('Codex can write files now', {}, { timeout: 4000 })
    await expect(c.queryByRole('group', { name: 'Codex can’t write files on this computer' })).toBeNull()
  },
}

export const DisconnectDialog = {
  ...story('/beta/setup/computer', { apply: () => confirmDisconnect(getState().betaSetup.computer) }),
  name: 'Computer, disconnect dialog',
  play: async () => {
    await screen.findByRole('dialog', { name: 'Disconnect Quân’s MacBook Pro?' })
  },
}

export const DisconnectComputer = {
  ...story('/beta/setup/computer'),
  name: 'Disconnect a computer',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Disconnect' }))
    const d = within(await screen.findByRole('dialog', { name: 'Disconnect Quân’s MacBook Pro?' }))
    await userEvent.click(d.getByRole('button', { name: 'Disconnect' }))
    await c.findByRole('button', { name: 'Connect computer' })
  },
}

/* ---------- Accounts ---------- */

export const Accounts = {
  ...story('/beta/setup/accounts'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByRole('link', { name: 'Manage Email' })).toHaveAttribute('href', '#/beta/channels')
    // Setup shows the channels the Channels page connected.
    await expect(c.getByRole('link', { name: 'Manage Telegram' })).toHaveAttribute('href', '#/beta/channels')
    await expect(c.getByText('Chatting as @quanvu')).toBeVisible()
    await expect(c.getByText('quan@in.legan.app')).toBeVisible()
    await expect(c.getAllByText('Coming later')).toHaveLength(2)
  },
}

/* ---------- Templates ---------- */

export const Templates = {
  ...story('/beta/setup/templates'),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByRole('link', { name: /Bản ghi nhớ pháp lý/ })
    await userEvent.click(c.getByRole('button', { name: /^Default for Contract:/ }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Bản ghi nhớ pháp lý' }))
    await expect(c.getByRole('button', { name: /^Default for Contract:/ })).toHaveTextContent('Bản ghi nhớ pháp lý')
  },
}

export const TemplateDocument = {
  ...story('/beta/setup/templates/tpl-letter'),
  name: 'Template preview, document',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByRole('img', { name: 'Preview of Công văn Minh Corp' })
    await expect(c.getByText('Độc lập - Tự do - Hạnh phúc')).toBeVisible()
  },
}

export const TemplateDeck = {
  ...story('/beta/setup/templates/tpl-board'),
  name: 'Template preview, deck',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByRole('img', { name: 'Preview of Board update 2026' })
    await userEvent.click(c.getByRole('button', { name: 'Set as default for Client proposal' }))
    await expect(c.getAllByText('Default')).toHaveLength(2)
  },
}

export const UploadTemplate = {
  ...story('/beta/setup/templates'),
  name: 'Upload a template',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    // Let the wrong file through so the template check, not the browser filter, rejects it.
    const user = userEvent.setup({ applyAccept: false })
    await userEvent.click(await c.findByRole('button', { name: 'Upload template' }))
    const d = within(await screen.findByRole('dialog', { name: 'Upload template' }))
    await userEvent.click(d.getByRole('button', { name: 'Upload' }))
    await expect(d.getByRole('alert')).toHaveTextContent('Choose a .docx or .pptx file.')
    await user.upload(d.getByLabelText('Template file'), new File(['%PDF'], 'scan.pdf', { type: 'application/pdf' }))
    await expect(d.getByRole('alert')).toHaveTextContent('scan.pdf is not a Word or PowerPoint file')
    const docx = new File(['PK'.repeat(4000)], 'hop-dong-dich-vu.docx', { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' })
    await userEvent.upload(d.getByLabelText('Template file'), docx)
    await expect(d.queryByRole('alert')).toBeNull()
    await expect(d.getByRole('textbox', { name: 'Name' })).toHaveValue('Hop dong dich vu')
    await userEvent.clear(d.getByRole('textbox', { name: 'Name' }))
    await userEvent.type(d.getByRole('textbox', { name: 'Name' }), 'Hợp đồng dịch vụ tư vấn')
    await userEvent.click(d.getByRole('button', { name: /^Document type:/ }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Contract' }))
    await expect(d.getByRole('checkbox', { name: 'Use as the default for this type' })).toBeChecked()
    await userEvent.click(d.getByRole('button', { name: 'Upload' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Upload template' })).toBeNull())
    await expect(c.getByRole('link', { name: /Hợp đồng dịch vụ tư vấn/ })).toBeVisible()
    await expect(c.getByRole('button', { name: /^Default for Contract:/ })).toHaveTextContent('Hợp đồng dịch vụ tư vấn')
  },
}

export const UploadTemplateReady = {
  ...story('/beta/setup/templates', { apply: () => openUpload(undefined, SAMPLES[0]) }),
  name: 'Upload a template, file chosen',
  play: async () => {
    const d = within(await screen.findByRole('dialog', { name: 'Upload template' }))
    await expect(d.getByRole('textbox', { name: 'Name' })).toHaveValue('Hop dong dich vu tu van')
  },
}

export const UploadTemplateError = {
  ...story('/beta/setup/templates', { apply: () => openUpload(undefined, SAMPLES[2]) }),
  name: 'Upload a template, invalid file',
  play: async () => {
    const d = within(await screen.findByRole('dialog', { name: 'Upload template' }))
    await expect(d.getByRole('alert')).toHaveTextContent('not a Word or PowerPoint file')
    await userEvent.click(d.getByRole('button', { name: 'Too large' }))
    await expect(d.getByRole('alert')).toHaveTextContent('larger than 20 MB')
  },
}

/* ---------- Guidelines ---------- */

export const Guidelines = {
  ...story('/beta/setup/guidelines'),
  name: 'Writing guidelines',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByRole('group', { name: 'Tone' })
    await userEvent.click(c.getByRole('tab', { name: /Board deck/ }))
    await c.findByRole('group', { name: 'Board deck' })
  },
}

export const EditGuideline = {
  ...story('/beta/setup/guidelines'),
  name: 'Edit a guideline',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const tone = within(await c.findByRole('group', { name: 'Tone' }))
    const body = tone.getByRole('textbox', { name: 'Tone guideline' })
    await userEvent.type(body, ' Câu không quá 25 từ.')
    await expect(tone.getByRole('status')).toHaveTextContent('Saving…')
    await waitFor(() => expect(tone.getByRole('status')).toHaveTextContent('Saved'), { timeout: 3000 })
    await userEvent.click(tone.getByRole('button', { name: 'Add example' }))
    await userEvent.type(tone.getByRole('textbox', { name: 'Example 2 to avoid' }), 'rất là quan trọng')
    await userEvent.type(tone.getByRole('textbox', { name: 'Example 2 to write instead' }), 'quan trọng')
    await userEvent.click(c.getByRole('tab', { name: /Legal memo/ }))
    await userEvent.click(c.getByRole('tab', { name: /All documents/ }))
    const again = within(await c.findByRole('group', { name: 'Tone' }))
    await expect(again.getByRole('textbox', { name: 'Tone guideline' }).value).toContain('Câu không quá 25 từ.')
    await expect(again.getByRole('textbox', { name: 'Example 2 to write instead' })).toHaveValue('quan trọng')
  },
}

export const GuidelineSaved = {
  ...story('/beta/setup/guidelines', { apply: () => saveGuideline('g-tone', {
    body: 'Viết trang trọng, rõ ràng và trực tiếp. Nêu kết luận trước, sau đó trình bày căn cứ. Không dùng từ ngữ cảm thán hoặc quảng cáo. Câu không quá 25 từ.',
  }) }),
  name: 'Writing guidelines, saved edit',
  play: async ({ canvasElement }) => {
    const tone = within(await within(canvasElement).findByRole('group', { name: 'Tone' }))
    await expect(tone.getByRole('status')).toHaveTextContent('Saved')
  },
}

export const GuidelinesFresh = {
  ...story('/beta/setup/guidelines', { fresh: true }),
  name: 'Writing guidelines, empty',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByText('No writing guidelines yet')
  },
}

/* ---------- Start guide ---------- */

export const StartWork = {
  ...story('/beta/start', { fresh: true }),
  name: 'Start guide, kind of work',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByRole('heading', { name: 'What kind of work do you do?' })
    await expect(c.getByRole('list', { name: 'Step 1 of 3' })).toBeVisible()
    await expect(c.queryByRole('button', { name: 'Back' })).toBeNull()
  },
}

export const StartComputer = {
  ...story('/beta/start', { fresh: true, arrive: false, apply: onboardAt('computer') }),
  name: 'Start guide, connect your computer',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByText(/npx legan-worker connect [A-Z0-9]{4}-\d{4}/)
    await waitFor(() => expect(c.getByText('Waiting for your computer')).toBeVisible())
  },
}

export const StartComputerReady = {
  ...story('/beta/start', { fresh: true, apply: () => { onboardAt('computer')(); demoState('codex_sandbox') } }),
  name: 'Start guide, computer ready',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByRole('heading', { name: 'Your computer is ready' })
    await waitFor(() => expect(c.getByText('Claude Code 2.1.4 ready')).toBeVisible())
    await expect(c.getByText(/Codex can’t write files on this computer/)).toBeVisible()
    await expect(c.getByRole('link', { name: 'Fix it in Setup' })).toHaveAttribute('href', '#/beta/setup/computer')
  },
}

export const StartFirstTask = {
  ...story('/beta/start', { fresh: true, apply: () => { onboardAt('first-task', 'consulting')(); pairOnline() } }),
  name: 'Start guide, first task',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByRole('heading', { name: 'What should Legan do first?' })
    await waitFor(() => expect(c.getByText(/starts right away on Quân’s MacBook Pro with Claude Code/)).toBeVisible())
    await expect(c.getAllByRole('button', { name: /lưu vào/ })).toHaveLength(3)
  },
}

export const CompleteOnboarding = {
  ...story('/beta/start', { fresh: true, arrive: false }),
  name: 'Complete the start guide',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    // 1. One tap on the kind of work moves on.
    await userEvent.click(await c.findByRole('button', { name: /^Law/ }))

    // 2. The computer connects while the guide waits, and the guide moves on by itself.
    await c.findByText(/npx legan-worker connect/)
    await userEvent.keyboard('{Escape}')
    await c.findByRole('heading', { name: 'What kind of work do you do?' })
    await expect(c.getByRole('button', { name: 'Law, chosen' })).toHaveFocus()
    await userEvent.click(c.getByRole('button', { name: /^Law/ }))
    await userEvent.click(await c.findByRole('button', { name: 'Simulate connection' }))
    await c.findByRole('heading', { name: 'What should Legan do first?' }, { timeout: 3000 })

    // 3. Enter on an empty brief asks for one. An example fills it, and Enter hands it over.
    const brief = c.getByRole('textbox', { name: 'What should Legan do first?' })
    await userEvent.click(brief)
    await userEvent.keyboard('{Enter}')
    await expect(brief).toHaveAccessibleDescription('Describe the task, or pick an example.')
    await userEvent.click(c.getByRole('button', { name: /Soạn mẫu thỏa thuận bảo mật/ }))
    await expect(brief).toHaveValue('Soạn mẫu thỏa thuận bảo mật song ngữ Việt Anh, lưu vào nda.md')
    await waitFor(() => expect(brief).toHaveFocus())
    await userEvent.keyboard('{Enter}')

    // The guide ends on the real task, already running, with Get started first in the sidebar.
    await c.findByRole('heading', { name: 'Soạn mẫu thỏa thuận bảo mật song ngữ Việt Anh, lưu vào nda.md' })
    await waitFor(() => expect(getState().betaSetup.onboarding).toMatchObject({ step: 'done', workType: 'law' }))
    const id = getState().betaSetup.onboarding.taskId
    await waitFor(() => expect(getState().tasks.find(t => t.id === id).runs).toHaveLength(1))
    await expect(c.getByRole('link', { name: 'Get started, 2 of 5 done' })).toBeVisible()
  },
}

export const FinishLater = {
  ...story('/beta/start', { fresh: true, apply: onboardAt('first-task') }),
  name: 'Finish the start guide later',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.type(await c.findByRole('textbox', { name: 'What should Legan do first?' }), 'Rà soát hợp đồng')
    await userEvent.click(c.getByRole('link', { name: 'Finish later' }))
    await c.findByRole('link', { name: /Get started, 0 of 5 done/ })
    navigate('/beta/start')
    await expect(await c.findByRole('textbox', { name: 'What should Legan do first?' })).toHaveValue('Rà soát hợp đồng')
  },
}
