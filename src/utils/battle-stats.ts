type Stat = 'hp' | 'atk' | 'def' | 'spa' | 'spd' | 'spe';
export type Stats = Record<Stat, number>;

export function battleStats(species: { num: number; baseStats: Stats }, ivs: Stats, level: number,
  nature: { plus?: Stat; minus?: Stat }): Stats {
  const stats = { ...ivs };
  for (const key of Object.keys(ivs) as Stat[]) {
    const scaled = Math.floor((2 * species.baseStats[key] + ivs[key]) * level / 100);
    stats[key] = key === 'hp' ? species.num === 292 ? 1 : scaled + level + 10
      : Math.floor((scaled + 5) * (nature.plus === key ? 1.1 : nature.minus === key ? 0.9 : 1));
  }
  return stats;
}
