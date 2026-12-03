import type { XrPanelPage } from '../core/xr/panel';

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
