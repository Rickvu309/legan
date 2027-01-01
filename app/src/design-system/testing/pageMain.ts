import { within } from 'storybook/test'

export const pageMain = (canvasElement: HTMLElement) => within(canvasElement).findByRole('main', { busy: false })
