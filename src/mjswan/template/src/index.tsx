import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';
// Cut to the components the app renders: mantineCssPlugin in vite.config.ts.
import '@mantine/core/styles.css';

const container = document.getElementById('root');
if (container) {
  if (window.__pikachuXrSyncViewer) {
    void import('./teleop/xrSyncViewer').then(({ startXrSyncViewer }) => startXrSyncViewer(container)).catch((error: unknown) => {
      container.textContent = `动作预览加载失败：${String(error)}`;
      console.error(error);
    });
  } else {
    const root = createRoot(container);
    root.render(
      <React.StrictMode>
        <App />
      </React.StrictMode>
    );
  }
}
