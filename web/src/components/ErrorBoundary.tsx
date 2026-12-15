import { Component, type ErrorInfo, type ReactNode } from 'react'
import { Button } from '../design-system/primitives/Button/Button'
import { Eyebrow } from '../design-system/primitives/Eyebrow/Eyebrow'

interface Props {
  children: ReactNode
  resetKey?: string
}

interface State {
  error: Error | null
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Unhandled render error:', error, info.componentStack)
  }

  componentDidUpdate(prevProps: Props) {
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ error: null })
    }
  }

  render() {
    const { error } = this.state
    if (!error) return this.props.children
    return (
      <main className="eb-root" role="alert">
        <div className="eb-inner">
          <Eyebrow>Something went wrong</Eyebrow>
          <h1 className="eb-title">This view ran into an unexpected error.</h1>
          {error.message && <p className="eb-message">{error.message}</p>}
          <div className="eb-actions">
            <Button variant="primary" size="sm" onClick={() => this.setState({ error: null })}>
              Try again
            </Button>
            <Button variant="quiet" size="sm" onClick={() => window.location.reload()}>
              Reload
            </Button>
          </div>
        </div>
      </main>
    )
  }
}
