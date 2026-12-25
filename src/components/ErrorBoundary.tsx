import { Component, type ReactNode } from 'react';
import { t } from '../lib/i18n';
import * as native from '../lib/native';
import { serializeProject } from '../lib/project';
import { get } from '../state/store';
import { save } from '../state/actions';

interface State {
  error: Error | null;
}

export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: { componentStack?: string | null }) {
    console.error('UI error', error);
    native.logMessage('error', `UI error: ${error.stack ?? error.message}${info.componentStack ?? ''}`);
    const s = get();
    if (s.dirty) void native.saveRecovery(serializeProject(s.project)).catch((e) => native.logMessage('error', `Couldn't save the recovery file: ${String(e)}`));
  }

  private async saveAndReload() {
    if (await save().catch(() => false)) window.location.reload();
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="crash" role="alert">
        <h1>Something went wrong</h1>
        <p>The window hit an unexpected error. Your work is still in memory, and unsaved changes were copied to a recovery file.</p>
        <pre>{error.message}</pre>
        <div className="row">
          <button className="btn primary" onClick={() => void this.saveAndReload()}>
            {t('Save and Reload')}
          </button>
          <button className="btn" onClick={() => this.setState({ error: null })}>
            {t('Try Again')}
          </button>
        </div>
      </div>
    );
  }
}
