import type { Meta, StoryObj } from '@storybook/react-vite'
import { pageParameters } from '../../StoryPage.tsx'
import { Prototype } from './prototype.tsx'

const meta = {
  title: 'Prototypes/Factory',
  id: 'factory-prototype',
  tags: ['!autodocs'],
  parameters: pageParameters,
  component: Prototype,
} satisfies Meta<typeof Prototype>

export default meta

type Story = StoryObj<typeof meta>

const list = (tab: string) => `/project/client-portal?tab=${tab}`

export const Journey: Story = { name: 'Start here: the whole journey', args: { scene: 'blueprintDraft', path: list('requirements') } }
export const Requirements: Story = { args: { scene: 'ready', path: list('requirements') } }
export const RequirementsEmpty: Story = { args: { scene: 'empty', path: list('requirements') } }
export const RequirementsLoading: Story = { args: { scene: 'loading', path: list('requirements') } }
export const RequirementsNotLoaded: Story = { args: { scene: 'loadFailed', path: list('requirements') } }
export const RequirementsMany: Story = { args: { scene: 'many', path: list('requirements') } }
export const Blueprints: Story = { args: { scene: 'blueprintEdited', path: list('blueprints') } }
export const BlueprintsEmpty: Story = { args: { scene: 'empty', path: list('blueprints') } }
export const WorkOrders: Story = { args: { scene: 'review', path: list('work-orders') } }
export const WorkOrdersEmpty: Story = { args: { scene: 'empty', path: list('work-orders') } }
export const Requirement: Story = { args: { scene: 'ready', path: '/requirement/REQ-1' } }
export const RequirementEdited: Story = { args: { scene: 'ready', path: '/requirement/REQ-3' } }
export const RequirementNew: Story = { args: { scene: 'ready', path: '/requirement/REQ-4' } }
export const RequirementNotSaved: Story = { args: { scene: 'refused', path: '/requirement/REQ-1' } }
export const RequirementNotFound: Story = { args: { scene: 'ready', path: '/requirement/REQ-99' } }
export const BlueprintDraft: Story = { args: { scene: 'blueprintDraft', path: '/blueprint/BP-1' } }
export const BlueprintApproved: Story = { args: { scene: 'ready', path: '/blueprint/BP-1' } }
export const BlueprintEdited: Story = { args: { scene: 'blueprintEdited', path: '/blueprint/BP-1' } }
export const NewRequirement: Story = { args: { scene: 'ready', path: list('requirements'), compose: 'requirements' } }
export const NewBlueprint: Story = { args: { scene: 'ready', path: list('blueprints'), compose: 'blueprints' } }
export const NewWorkOrder: Story = { args: { scene: 'ready', path: list('work-orders'), compose: 'work-orders' } }
export const SettingsComputers: Story = { args: { scene: 'ready', path: '/settings/agents/computer' } }
export const SettingsBuildComputer: Story = { args: { scene: 'ready', path: '/settings/computer/m-studio' } }
export const SettingsAccountComputer: Story = { args: { scene: 'ready', path: '/settings/computer/m-work' } }
export const SettingsWindowsComputer: Story = { args: { scene: 'ready', path: '/settings/computer/m-office' } }
export const OrderDraft: Story = { name: 'Work order: draft', args: { scene: 'draft', path: '/work-order/WO-1' } }
export const OrderReady: Story = { name: 'Work order: ready', args: { scene: 'ready', path: '/work-order/WO-1' } }
export const OrderNothingChosen: Story = { name: 'Work order: nothing chosen', args: { scene: 'noTarget', path: '/work-order/WO-1' } }
export const OrderNoComputer: Story = { name: 'Work order: no computer', args: { scene: 'noComputers', path: '/work-order/WO-1' } }
export const OrderAllBlocked: Story = { name: 'Work order: all blocked', args: { scene: 'allBlocked', path: '/work-order/WO-1' } }
export const OrderQueued: Story = { name: 'Work order: queued', args: { scene: 'queued', path: '/work-order/WO-1' } }
export const OrderRunning: Story = { name: 'Work order: running', args: { scene: 'running', path: '/work-order/WO-1' } }
export const OrderNeedsInput: Story = { name: 'Work order: needs input', args: { scene: 'needsInput', path: '/work-order/WO-1' } }
export const OrderFailed: Story = { name: 'Work order: failed', args: { scene: 'failed', path: '/work-order/WO-1' } }
export const OrderLost: Story = { name: 'Work order: lost', args: { scene: 'lost', path: '/work-order/WO-1' } }
export const OrderReadyForReview: Story = { name: 'Work order: ready for review', args: { scene: 'review', path: '/work-order/WO-1' } }
export const OrderChangesRequested: Story = { name: 'Work order: changes requested', args: { scene: 'changesRequested', path: '/work-order/WO-1' } }
export const OrderSecondAttempt: Story = { name: 'Work order: second attempt', args: { scene: 'secondReview', path: '/work-order/WO-1' } }
export const OrderAccepted: Story = { name: 'Work order: accepted', args: { scene: 'accepted', path: '/work-order/WO-1' } }
export const OrderDelivering: Story = { name: 'Work order: delivering', args: { scene: 'delivering', path: '/work-order/WO-1' } }
export const OrderDeliveryFailed: Story = { name: 'Work order: delivery failed', args: { scene: 'deliveryFailed', path: '/work-order/WO-1' } }
export const OrderDelivered: Story = { name: 'Work order: delivered', args: { scene: 'delivered', path: '/work-order/WO-1' } }

const ALL_MET = { verdicts: { c1: 'met', c2: 'met', c3: 'met', c4: 'met' } } as const
const ONE_NOT_MET = { verdicts: { ...ALL_MET.verdicts, c2: 'unmet' }, notes: { c2: 'Hóa đơn đã thanh toán sáng nay vẫn nhận email nhắc.' } } as const
const CHANGES = { ...ONE_NOT_MET, step: 'changes', note: 'An invoice paid this morning still got the email. Filter on the status, and add a test for paid and void.', lessonOpen: true, lesson: 'Every invoice query must filter on the status.' } as const
const REVIEW = '/work-order/WO-1/review'

export const Review: Story = { args: { scene: 'review', path: REVIEW } }
export const ReviewOneNotMet: Story = { args: { scene: 'review', path: REVIEW, start: ONE_NOT_MET } }
export const ReviewAcceptStep: Story = { args: { scene: 'review', path: REVIEW, start: { ...ALL_MET, step: 'accept' } } }
export const ReviewRequestChanges: Story = { args: { scene: 'review', path: REVIEW, start: CHANGES } }
export const ReviewSpecChange: Story = { args: { scene: 'review', path: REVIEW, start: { ...CHANGES, target: 'requirement', why: 'Finance wants no email at all once a client has a payment plan.' } } }
export const ReviewSecondAttempt: Story = { args: { scene: 'secondReview', path: REVIEW } }
export const ReviewDecided: Story = { args: { scene: 'accepted', path: REVIEW } }
export const ReviewLargeDiff: Story = { args: { scene: 'review', path: REVIEW, patch: 'large' } }
export const ReviewCutOff: Story = { args: { scene: 'review', path: REVIEW, patch: 'cut' } }
export const ReviewNoEvidence: Story = { args: { scene: 'review', path: REVIEW, patch: 'none' } }
