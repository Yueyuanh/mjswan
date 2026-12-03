/** Host-owned actions, drawn by the engine inside the immersive scene. */
export interface XrPanelButton {
  id: string;
  label: string;
  /** Require a continuous hold before sending the press callback. */
  holdSeconds?: number;
}

export interface XrPanelPage {
  label: string;
  /** Clockwise from twelve o'clock, at most eight buttons. */
  buttons: readonly (XrPanelButton | null)[];
}

export interface XrPanelConfig {
  pages: readonly XrPanelPage[];
  recenterOnEntry?: boolean;
  openOnEntry?: boolean;
  guide?: readonly string[];
  /** A held button sends true once, then false on release or tracking loss. */
  onAction(id: string, pressed: boolean): void;
}

export interface XrMove {
  forward: number;
  right: number;
  turn: number;
  up?: number;
}

export type PanelHit = 'close' | 'page' | 'stop' | 'guide' | number | null;

/** Coordinates are divided by the panel radius, with +Y pointing up. */
export function radialHit(x: number, y: number, open: boolean): PanelHit {
  const radius = Math.hypot(x, y);
  if (radius > 1) return null;
  if (!open || radius < 0.22) return 'close';
  if (radius >= 0.62) {
    return Math.floor(((Math.atan2(x, y) + Math.PI / 8 + 2 * Math.PI) % (2 * Math.PI)) / (Math.PI / 4));
  }
  if (Math.abs(x) < 0.36 && y > 0.28 && y < 0.57) return 'page';
  if (Math.abs(x) < 0.36 && y < -0.28 && y > -0.57) return 'stop';
  return null;
}
