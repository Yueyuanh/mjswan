import { useEffect, useState } from 'react';
import type { MjswanEngine } from '../engine';
import type { DownloadUpdate } from '../loading_progress';
import {
  V038PilotController,
  type V038ControllerSnapshot,
} from './v038Orchestrator';

export interface V038ControlsBinding {
  controller: V038PilotController;
  snapshot: V038ControllerSnapshot;
  showFloatingFsm: boolean;
  setShowFloatingFsm: (show: boolean) => void;
  showFloatingSafety: boolean;
  setShowFloatingSafety: (show: boolean) => void;
}

export function useV038Controller(
  engine: MjswanEngine | null,
  active: boolean,
  baseUrl: string,
  onDownload?: (update: DownloadUpdate) => void,
  onError?: (message: string) => void,
): V038ControlsBinding | null {
  const [controller, setController] = useState<V038PilotController | null>(null);
  const [snapshot, setSnapshot] = useState<V038ControllerSnapshot | null>(null);
  const [showFloatingFsm, setShowFloatingFsm] = useState(true);
  const [showFloatingSafety, setShowFloatingSafety] = useState(false);

  useEffect(() => {
    if (!engine || !active) {
      engine?.setControlStepHook(null);
      setController(null);
      setSnapshot(null);
      return;
    }
    let cancelled = false;
    let instance: V038PilotController | null = null;
    let unsubscribe: (() => void) | null = null;

    void V038PilotController.create(baseUrl, () => engine.reset(), onDownload)
      .then((ctrl) => {
        if (cancelled) {
          ctrl.dispose();
          return;
        }
        instance = ctrl;
        engine.setControlStepHook(ctrl);
        setController(ctrl);
        unsubscribe = ctrl.subscribe(setSnapshot);
      })
      .catch((err) => {
        if (!cancelled) {
          console.warn('[useV038Controller] V038 orchestrator unavailable:', err);
          onError?.(err instanceof Error ? err.message : String(err));
        }
      });

    return () => {
      cancelled = true;
      unsubscribe?.();
      engine.setControlStepHook(null);
      instance?.dispose();
      setController(null);
      setSnapshot(null);
    };
  }, [engine, active, baseUrl, onDownload, onError]);

  if (!controller || !snapshot) return null;
  return {
    controller,
    snapshot,
    showFloatingFsm,
    setShowFloatingFsm,
    showFloatingSafety,
    setShowFloatingSafety,
  };
}
