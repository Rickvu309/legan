import type { ComponentType, ReactNode } from 'react'
import type { Step as StepName, StepProps } from './live.ts'
import { AgainStep, AuthPage, CodeStep, EmailStep, LinkStep, StillInStep, WorkspaceStep } from './screens.tsx'

const STEPS = { email: EmailStep, code: CodeStep, workspace: WorkspaceStep, link: LinkStep, again: AgainStep, 'still-in': StillInStep } satisfies { [K in StepName]: ComponentType<StepProps[K]> }

type AuthFlowProps = { step: StepName; props: StepProps[StepName]; home?: string; legal?: boolean; aside?: ReactNode }

export function AuthFlow({ step, props, home, legal, aside }: AuthFlowProps) {
  const Step = STEPS[step] as ComponentType<StepProps[StepName]>
  return (
    <AuthPage step={step} home={home} legal={legal} aside={aside}>
      <Step {...props} />
    </AuthPage>
  )
}
