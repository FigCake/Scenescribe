import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import 'pretendard/dist/web/variable/pretendardvariable.css';
import '@fontsource-variable/archivo/wdth.css';
import '@fontsource-variable/archivo/wdth-italic.css';
import '@fontsource-variable/geist-mono/wght.css';
import './styles/app.css';
import { App } from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { init } from './state/startup';
import { logMessage } from './lib/native';

window.addEventListener('error', (e) => logMessage('error', `Uncaught: ${e.error?.stack ?? e.message}`));
window.addEventListener('unhandledrejection', (e) => logMessage('error', `Unhandled: ${e.reason?.stack ?? String(e.reason)}`));

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);

void init();
