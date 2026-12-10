import { Component, StrictMode, type ErrorInfo, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/tokens.css';
import { App } from './App.js';

interface ErrorBoundaryState {
  errorMessage: string | null;
}

class AppErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { errorMessage: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { errorMessage: error.message || 'Unexpected rendering error' };
  }

  override componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Boundary displays a recoverable alert banner without leaking stack traces to the DOM.
  }

  override render(): ReactNode {
    if (this.state.errorMessage !== null) {
      return (
        <main
          role="alert"
          style={{
            margin: '2rem auto',
            maxWidth: '520px',
            padding: '1.25rem',
            borderRadius: 'var(--radius-md)',
            background: 'var(--bg-surface)',
            border: '1px solid var(--status-crit)',
            color: 'var(--text-primary)',
          }}
        >
          <h1 style={{ marginTop: 0, fontSize: '1.1rem' }}>Mission Control Recovery</h1>
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.9rem' }}>
            {this.state.errorMessage}
          </p>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              window.location.reload();
            }}
          >
            Reload Dashboard
          </button>
        </main>
      );
    }
    return this.props.children;
  }
}

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('Root element #root not found');
}

createRoot(rootEl).render(
  <StrictMode>
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  </StrictMode>,
);
