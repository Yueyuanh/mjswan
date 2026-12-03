export function crawlLimits(project: string | null): readonly [number, number] {
  return project === 'Pikachu V038 Pilot' ? [-0.5, 0.5] : [-0.3, 0.3];
}
