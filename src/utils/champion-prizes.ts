import { hatchData } from '../main/companion/hatch-data.js';
import { object } from '../main/usage/jsonl.js';

export interface ChampionPrize {
  speciesID: number;
  isShiny: boolean;
}

const baseSpecies = new Set(hatchData.filter(([, parent]) => !parent).map(([id]) => id));

export function validChampionPrize(value: unknown): value is ChampionPrize {
  const prize = object(value);
  return typeof prize?.speciesID === 'number' && baseSpecies.has(prize.speciesID) && typeof prize.isShiny === 'boolean';
}

export function validChampionClaims(value: unknown): value is Record<string, ChampionPrize> {
  const claims = object(value);
  return !!claims && Object.entries(claims).every(([runID, prize]) => runID.trim().length > 0 && validChampionPrize(prize));
}

export function validChampionQueue(value: unknown): value is ChampionPrize[] {
  return Array.isArray(value) && value.every(validChampionPrize);
}

export function samePrize(first: ChampionPrize, second: ChampionPrize): boolean {
  return first.speciesID === second.speciesID && first.isShiny === second.isShiny;
}
