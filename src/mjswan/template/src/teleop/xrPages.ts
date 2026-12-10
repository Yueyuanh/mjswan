import type { XrPanelPage } from '../core/xr/panel';

export interface SkyboxOption { id: string; label: string; path: string | null }

export function skyboxPages(options: readonly SkyboxOption[]): XrPanelPage[] {
  const pages: XrPanelPage[] = [];
  for (let start = 0; start < options.length; start += 8) {
    pages.push({ label: `Sky ${1 + start / 8}/${Math.ceil(options.length / 8)}`,
      buttons: options.slice(start, start + 8).map(({ id, label }) => ({ id: `sky:${id}`, label })) });
  }
  return pages;
}

const buttons = (prefix: string) => [
  { id: `${prefix}forward`, label: 'Forward' },
  { id: `${prefix}turnRight`, label: 'Turn R' },
  { id: `${prefix}right`, label: 'Right' },
  prefix ? { id: 'near', label: 'Near robot' } : { id: 'crawl', label: 'Crawl' },
  { id: `${prefix}back`, label: 'Back' },
  prefix ? { id: 'reset', label: 'Reset' } : { id: 'biped', label: 'Biped' },
  { id: `${prefix}left`, label: 'Left' },
  { id: `${prefix}turnLeft`, label: 'Turn L' },
];

export const XR_TELEOP_PAGES: readonly XrPanelPage[] = [
  { label: 'Robot', buttons: buttons('') },
  { label: 'View', buttons: buttons('view:') },
  { label: 'Actions', buttons: [
    { id: 'near', label: 'Near robot' }, { id: 'skin', label: 'Skin view' },
    { id: 'reset', label: 'Reset' }, { id: 'view:down', label: 'Lower view' },
    { id: 'exit', label: 'Hold Exit', holdSeconds: 1 }, { id: 'view:up', label: 'Raise view' }, null, null,
  ] },
];
