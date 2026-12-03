import { describe, expect, it } from 'vitest';
import { radialHit } from '../panel';

describe('wrist panel hit regions', () => {
  it('keeps the close cross in the center and page/stop inside the ring', () => {
    expect(radialHit(0, 0, true)).toBe('close');
    expect(radialHit(0, 0.42, true)).toBe('page');
    expect(radialHit(0, -0.42, true)).toBe('stop');
    expect(radialHit(0.4, 0, true)).toBe(null);
    expect(radialHit(1.01, 0, true)).toBe(null);
  });

  it('maps the eight directions clockwise, without holes on sector boundaries', () => {
    for (let i = 0; i < 8; i++) {
      const angle = i * Math.PI / 4;
      expect(radialHit(Math.sin(angle) * 0.8, Math.cos(angle) * 0.8, true)).toBe(i);
    }
    for (let angle = 0; angle < Math.PI * 2; angle += 0.01) {
      expect(typeof radialHit(Math.sin(angle) * 0.8, Math.cos(angle) * 0.8, true)).toBe('number');
    }
    expect(radialHit(0.9, 0, false)).toBe('close');
  });
});
