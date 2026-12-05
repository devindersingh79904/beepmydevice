/** Entry point. Stylesheet order matters: tokens first. */

import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';

import '@/styles/tokens.css';
import '@/styles/base.css';
import '@/styles/layout.css';

import {reportFirebaseStatus} from '@/config/firebase';
import {logEnvironment} from '@/config/env';
import {App} from '@/App';
import {ErrorBoundary} from '@/components/ErrorBoundary';

logEnvironment();
reportFirebaseStatus();

const container = document.getElementById('root');
if (container === null) {
  throw new Error('index.html is missing its #root element');
}

createRoot(container).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
