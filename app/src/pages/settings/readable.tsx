import { Component } from 'react'
import type { ReactNode } from 'react'
import type { Computer } from '../../../../shared/index.ts'

type Props = { computer: Computer; instead: ReactNode; children: ReactNode }
type State = { computer: Computer; failed: boolean }

export class Readable extends Component<Props, State> {
  override state: State = { computer: this.props.computer, failed: false }

  static getDerivedStateFromError(): Partial<State> {
    return { failed: true }
  }

  static getDerivedStateFromProps({ computer }: Props, state: State): State | null {
    return computer === state.computer ? null : { computer, failed: false }
  }

  override render() {
    return this.state.failed ? this.props.instead : this.props.children
  }
}
