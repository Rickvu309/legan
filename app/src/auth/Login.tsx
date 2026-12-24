import { DesignSystemProvider } from '../design-system/signin.ts'
import { AuthFlow } from './AuthFlow.tsx'
import { useLiveSignIn } from './live.ts'
import type { SignInEnv } from './live.ts'

const legalIsOpen = () => document.querySelector('meta[name="legan-legal"]') !== null

export function Login({ env }: { env?: SignInEnv }) {
  const { step, props } = useLiveSignIn(env)
  return (
    <DesignSystemProvider>
      <AuthFlow step={step} props={props} home="/" legal={legalIsOpen()} />
    </DesignSystemProvider>
  )
}
