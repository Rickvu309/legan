import { DesignSystemProvider } from '../design-system/signin.ts'
import { AuthFlow } from './AuthFlow.tsx'
import { useLiveSignIn } from './live.ts'
import type { SignInEnv } from './live.ts'

export function Login({ env }: { env?: SignInEnv }) {
  const { step, props } = useLiveSignIn(env)
  return (
    <DesignSystemProvider>
      <AuthFlow step={step} props={props} home="/" />
    </DesignSystemProvider>
  )
}
