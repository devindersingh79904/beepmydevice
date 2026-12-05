/** The root error boundary: a render error shows a way out instead of a blank page. */

import {Component} from 'react';
import type {ErrorInfo, ReactNode} from 'react';

import {Button} from '@/components/primitives';
import {ERROR_BOUNDARY_STRINGS as T} from '@/constants/strings';
import {getLogger} from '@/utils/logger';

const logger = getLogger('error-boundary');

interface ErrorBoundaryProps {
  children: ReactNode;
  /** Injectable for tests; jsdom's `location.reload` cannot be replaced. */
  onReload?: () => void;
}

function reloadPage(): void {
  window.location.reload();
}

interface ErrorBoundaryState {
  failed: boolean;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {failed: false};

  static getDerivedStateFromError(): ErrorBoundaryState {
    return {failed: true};
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    logger.error('Unhandled render error', error, {component_stack: info.componentStack ?? ''});
  }

  render(): ReactNode {
    if (!this.state.failed) {
      return this.props.children;
    }

    return (
      <div className="auth-shell">
        <div className="auth-card" role="alert">
          <h1>{T.TITLE}</h1>
          <p className="text-muted" style={{margin: 'var(--space-3) 0 var(--space-6)'}}>
            {T.BODY}
          </p>
          <Button variant="primary" className="btn-block" onClick={this.props.onReload ?? reloadPage}>
            {T.RELOAD}
          </Button>
        </div>
      </div>
    );
  }
}
