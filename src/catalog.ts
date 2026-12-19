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

// Join records by the numeric ID at the end of their API URLs.
export const resourceId = (url: string): number => Number(url.match(/\/(\d+)\/?$/)?.[1]) || 0;
export const characterName = (character: Character): string => character.name || character.aliases.find(Boolean) || 'Unnamed character';

// Keep branch seats available for display while family names remain comparable across branches.
export function houseLabel(house: House): [string, string] {
  const name = house.name.trim().replace(/^House\s+(?:of\s+)?/i, '').replace(/\s+/g, ' ');
  const split = name.match(/^(.+?) of (.+)$/i);
  return split ? [split[1], split[2]] : [name, ''];
}

export function houseDisplayName(house: House): string {
  return houseLabel(house).filter(Boolean).join(' · ');
}

export function indexById<T extends { url: string }>(items: T[]): Map<number, T> {
  return new Map(items.map((item) => [resourceId(item.url), item]));
}

// Load the offline snapshot and auxiliary datasets together before building graph and artwork lookups.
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

  // Either side of the API can record a membership. The sets merge repeated links.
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
    // Recognition uses every photo. Membership questions use the narrower portraitIds list.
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
  };
}

export type Catalog = Awaited<ReturnType<typeof loadCatalog>>;

// Each house uses its own artwork. Callers can render a neutral shield when the image is unavailable.
export function houseSigil(catalog: Catalog, id: number, unavailable: ReadonlySet<string>) {
  const art = catalog.art.sigils[id];
  return art && !unavailable.has(art.path) ? art : null;
}
