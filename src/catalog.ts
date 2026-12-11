import { characterRelations, SupplementalRelations } from './character-relations';
import { buildHouseRelations } from './house-relations';

export interface Character {
  url: string;
  name: string;
  gender: string;
  culture: string;
  born: string;
  died: string;
  titles: string[];
  aliases: string[];
  father: string;
  mother: string;
  spouse: string;
  allegiances: string[];
  playedBy: string[];
}

export interface House {
  url: string;
  name: string;
  region: string;
  coatOfArms: string;
  words: string;
  seats: string[];
  founder: string;
  overlord: string;
  cadetBranches: string[];
  swornMembers: string[];
}

interface Artwork {
  path: string;
  source: string;
}

export interface ArtIndex {
  portraits: Record<number, Artwork & {
    kind: 'photo' | 'illustration';
    photoContext?: 'in-character' | 'cast';
    croppedPath?: string;
  }>;
  sigils: Record<number, Artwork>;
}

interface RegionMap {
  viewBox: string;
  regions: { name: string; path: string }[];
}

export interface Audit {
  fetchedAt: string;
  stats: {
    characters: number;
    houses: number;
    linkedCharacters: number;
    charactersWithoutHouse: number;
    charactersWithParentLinks: number;
    charactersWithoutName: number;
    housesWithoutBlazon: number;
  };
  parentCycles: Edge[][];
  overlordCycles: Edge[][];
  cadetBranchCycles: Edge[][];
  spouseAsymmetries: { from: number; to: number; toSpouse: number | null }[];
  selfSpouses: number[];
  parentRoleMismatches: (Edge & { gender: string })[];
  brokenReferences: ReferenceIssue[];
  duplicateLinks: ReferenceIssue[];
  membershipMismatches: { character: number; house: number; missing: string }[];
  duplicateCharacterNames: NameGroup[];
  duplicateHouseNames: NameGroup[];
}

interface ReferenceIssue {
  entity: 'characters' | 'houses';
  from: number;
  field: string;
  value: string;
}

interface Edge {
  from: number;
  field: string;
  to: number;
}

interface NameGroup {
  name: string;
  ids: number[];
}

export const resourceId = (url: string): number => Number(url.match(/\/(\d+)\/?$/)?.[1]) || 0;
export const characterName = (character: Character): string => character.name || character.aliases.find(Boolean) || 'Unnamed character';

export function houseLabel(house: House): [string, string] {
  const name = house.name.trim().replace(/^House\s+(?:of\s+)?/i, '').replace(/\s+/g, ' ');
  const split = name.match(/^(.+?) of (.+)$/i);
  return split ? [split[1], split[2]] : [name, ''];
}

export function indexById<T extends { url: string }>(items: T[]): Map<number, T> {
  return new Map(items.map((item) => [resourceId(item.url), item]));
}

export async function loadCatalog() {
  async function get<T>(file: string): Promise<T> {
    const response = await fetch(`data/${file}.json`);
    if (!response.ok) throw new Error(`Could not load ${file}`);
    return response.json() as Promise<T>;
  }

  const [characters, houses, art, audit, regionMap, supplemental] = await Promise.all([
    get<Character[]>('characters'), get<House[]>('houses'), get<ArtIndex>('artwork'), get<Audit>('audit'),
    get<RegionMap>('region-map'), get<SupplementalRelations>('character-links'),
  ]);
  const charactersById = indexById(characters);
  const housesById = indexById(houses);
  const memberships = new Map<number, Set<number>>();

  function addMembership(characterId: number, houseId: number) {
    if (!charactersById.has(characterId) || !housesById.has(houseId)) return;
    const linked = memberships.get(characterId) ?? new Set<number>();
    linked.add(houseId);
    memberships.set(characterId, linked);
  }

  for (const character of characters) {
    for (const url of character.allegiances) addMembership(resourceId(character.url), resourceId(url));
  }
  for (const house of houses) {
    for (const url of house.swornMembers) addMembership(resourceId(url), resourceId(house.url));
  }

  return {
    characters: characters.sort((a, b) => characterName(a).localeCompare(characterName(b))),
    houses: houses.sort((a, b) => a.name.localeCompare(b.name)),
    charactersById,
    housesById,
    memberships,
    characterRelations: characterRelations(charactersById, audit, supplemental),
    photoIds: characters.map((character) => resourceId(character.url)).filter((id) => art.portraits[id]?.kind === 'photo'),
    houseFamilyNames: [...new Set(houses.map((house) => houseLabel(house)[0]))].sort((a, b) => b.length - a.length),
    art,
    audit,
    regionMap,
    mappedRegions: new Set(regionMap.regions.filter(({ path }) => path).map(({ name }) => name)),
    portraitIds: characters.map((character) => resourceId(character.url))
      .filter((id) => art.portraits[id]?.kind === 'photo' && memberships.has(id)),
    ...buildHouseRelations(housesById, audit),
    ambiguousNames: new Set(audit.duplicateCharacterNames.flatMap((group) => group.ids)),
    sigilIds: houses.map((house) => resourceId(house.url)).filter((id) => art.sigils[id]),
  };
}

export type Catalog = Awaited<ReturnType<typeof loadCatalog>>;

export function houseSigil(catalog: Catalog, id: number, unavailable: ReadonlySet<string>) {
  // Set iteration visits ancestors in order of distance and skips repeat visits.
  const candidates = new Set([id]);
  for (const candidate of candidates) {
    const art = catalog.art.sigils[candidate];
    const house = catalog.housesById.get(candidate);
    if (art && house && !unavailable.has(art.path)) return { ...art, house };
    for (const parent of catalog.houseParents.get(candidate) ?? []) candidates.add(parent);
  }
  return null;
}
