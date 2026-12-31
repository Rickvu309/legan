import type { ComponentType, ReactNode } from 'react'
import type { EmailProps, Step as StepName, StepProps } from './live.ts'
import { AgainStep, AuthPage, CodeStep, EmailStep, LinkStep, StillInStep, WorkspaceStep } from './screens.tsx'
import { Join } from './join/Join.tsx'

const STEPS = { join: Join, email: EmailStep, code: CodeStep, workspace: WorkspaceStep, link: LinkStep, again: AgainStep, 'still-in': StillInStep } satisfies { [K in StepName]: ComponentType<StepProps[K]> }

type AuthFlowProps = { step: StepName; props: StepProps[StepName]; home?: string; legal?: boolean; aside?: ReactNode }

export function AuthFlow({ step, props, home, legal, aside }: AuthFlowProps) {
  const Step = STEPS[step] as ComponentType<StepProps[StepName]>
  const email = step === 'email' ? props as EmailProps : null
  return (
    <AuthPage step={step} home={home} legal={legal} aside={aside} forget={email?.lastMethod ? email.onForget : undefined}>
      <Step {...props} />
    </AuthPage>
  )
}
