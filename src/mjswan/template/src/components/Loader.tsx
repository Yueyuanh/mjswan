import React, { useSyncExternalStore } from 'react';
import { useLoading } from '../contexts/LoadingContext';
import { STARTUP_STEPS } from '../loading_progress';
import './Loader.css';

export const Loader: React.FC = () => {
  const { isLoading, loadingMessage, progress } = useLoading();
  const state = useSyncExternalStore(progress.subscribe, progress.getSnapshot);
  const startup = state.completed < state.total;
  const percent = Math.floor(state.completed / state.total * 100);

  if (!isLoading) {
    return null;
  }

  return (
    <div className="loader-overlay">
      <div className="loader-content" role="status" aria-live="polite">
        <div className="loader-heading"><span>Preparing your playground</span>
          <strong>{startup ? `${percent}%` : '…'}</strong></div>
        <p className="loader-message">{startup ? state.message : loadingMessage ?? 'Preparing scene'}</p>
        <progress className="loader-progress" aria-label="Completed startup steps"
          max={state.total} value={startup ? state.completed : undefined} />
        <p className="loader-detail" style={{ visibility: startup ? 'visible' : 'hidden' }}>
          {state.completed} / {state.total} steps complete</p>
        <ol className="loader-steps" style={{ visibility: startup ? 'visible' : 'hidden' }}>
          {STARTUP_STEPS.map((label, index) =>
            <li key={label} className={index < state.completed ? 'complete' : index === state.completed ? 'current' : ''}>
              <span>{index < state.completed ? '✓' : index + 1}</span>{label}</li>)}</ol>
        <div className="loader-download"><span>{(state.downloaded / 1048576).toFixed(1)} MB received</span>
          <span>{state.files} files · {state.active} downloading</span></div>
        <p className="loader-file" title={state.file ?? undefined}>{state.file ?? '\u00a0'}</p>
        <p className="loader-detail loader-hint">{startup && state.completed === 3
          ? 'Building the robot can take a moment. Progress advances when each step finishes.'
          : '\u00a0'}</p>
      </div>
    </div>
  );
};
