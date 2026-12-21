import type { ComponentType, ReactNode } from 'react'
import type { Step as StepName, StepProps } from './live.ts'
import { AuthPage, CodeStep, EmailStep, LinkStep, WorkspaceStep } from './screens.tsx'

const STEPS = { email: EmailStep, code: CodeStep, workspace: WorkspaceStep, link: LinkStep } satisfies { [K in StepName]: ComponentType<StepProps[K]> }

type AuthFlowProps = { step: StepName; props: StepProps[StepName]; home?: string; aside?: ReactNode }

export function AuthFlow({ step, props, home, aside }: AuthFlowProps) {
  const Step = STEPS[step] as ComponentType<StepProps[StepName]>
  return (
    <AuthPage step={step} home={home} aside={aside}>
      <Step {...props} />
    </AuthPage>
  )
}
