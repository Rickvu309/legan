import { DesignSystemProvider } from '../design-system/signin.js'
import { AuthFlow } from './AuthFlow.jsx'
import { useLiveSignIn } from './live.js'

export function Login({ env }) {
  const { step, props } = useLiveSignIn(env)
  return (
    <DesignSystemProvider>
      <AuthFlow step={step} props={props} home="/" />
    </DesignSystemProvider>
  )
}
