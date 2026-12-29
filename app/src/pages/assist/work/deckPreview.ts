export type SlideCount = { run: string | undefined; steps: number }

export function previewSteps(run: string | undefined, count: SlideCount | null) {
  return count && count.run === run ? count.steps : 0
}
