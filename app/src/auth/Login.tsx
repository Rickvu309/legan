import { useEffect } from 'react'
import { DesignSystemProvider } from '../design-system/signin.ts'
import { AuthFlow } from './AuthFlow.tsx'
import { COPY } from './copy.ts'
import { useLiveSignIn } from './live.ts'
import type { SignInEnv } from './live.ts'

const legalIsOpen = () => document.querySelector('meta[name="legan-legal"]') !== null

export function Login({ env }: { env?: SignInEnv }) {
  const { step, props } = useLiveSignIn(env)
  const signup = 'signup' in props && props.signup
  useEffect(() => {
    if (step === 'email') document.title = signup ? 'Sign up for Legan' : COPY.emailTitle
  }, [signup, step])
  return (
    <DesignSystemProvider>
      <AuthFlow step={step} props={props} home="/" legal={legalIsOpen()} />
    </DesignSystemProvider>
  )
}
