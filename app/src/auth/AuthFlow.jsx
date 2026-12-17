import { AuthPage, CodeStep, EmailStep, LinkStep, WorkspaceStep } from './screens.jsx'

const STEPS = { email: EmailStep, code: CodeStep, workspace: WorkspaceStep, link: LinkStep }

export function AuthFlow({ step, props, home, aside }) {
  const Step = STEPS[step]
  return (
    <AuthPage step={step} home={home} aside={aside}>
      <Step {...props} />
    </AuthPage>
  )
}
