import { Catalog, Character, characterName, houseLabel, resourceId } from './catalog';

export interface Session {
  ids: number[];
  index: number;
  options: number[];
  answers: boolean[];
  choice: number | null;
}

const normalize = (name: string) => name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();

export function quizName(character: Character, families: readonly string[]): string {
  const name = characterName(character);
  const parts = [...name.matchAll(/[\p{L}\p{N}][\p{L}\p{M}\p{N}'’-]*/gu)];
  const tokens = parts.map(([word]) => normalize(word));
  for (const family of families) {
    const words = normalize(family).split(' ');
    // "Nymeros Martell" can appear as just "Martell" in a character's name.
    const last = words.at(-1);
    if (tokens.length < 2 || last !== tokens.at(-1)) continue;
    let start = tokens.length - 1;
    let offset = words.length - 2;
    while (start > 1 && offset >= 0 && tokens[start - 1] === words[offset]) {
      start--;
      offset--;
    }
    if (start > 1 && tokens[start - 1] === 'of') start--;
    return name.slice(0, parts[start].index).trimEnd();
  }
  return name;
}

export function shuffle<T>(items: readonly T[]): T[] {
  const shuffled = [...items];
  for (let index = shuffled.length - 1; index > 0; index--) {
    const other = Math.floor(Math.random() * (index + 1));
    [shuffled[index], shuffled[other]] = [shuffled[other], shuffled[index]];
  }
  return shuffled;
}

function unavailableDistractors(catalog: Catalog, members: Set<number>): Set<number> {
  const excluded = new Set(members);
  const memberNames = new Set([...members].map((id) => normalize(houseLabel(catalog.housesById.get(id)!)[0])));
  for (const id of members) {
    for (const related of catalog.cadetFamily.get(id) ?? []) excluded.add(related);
    // Swearing to a vassal can also imply service to its overlord.
    const visited = new Set([id]);
    let lord = catalog.housesById.get(id)?.overlord;
    while (lord) {
      const lordId = resourceId(lord);
      if (visited.has(lordId)) break;
      visited.add(lordId);
      excluded.add(lordId);
      lord = catalog.housesById.get(lordId)?.overlord;
    }
  }
  for (const house of catalog.houses) {
    if (memberNames.has(normalize(houseLabel(house)[0]))) excluded.add(resourceId(house.url));
  }
  return excluded;
}

function allowedOptions(catalog: Catalog, members: Set<number>, options: number[]): boolean {
  if (options.length !== 3 || new Set(options).size !== 3 || options.filter((id) => members.has(id)).length !== 1) return false;
  const excluded = unavailableDistractors(catalog, members);
  const families = options.map((id) => catalog.housesById.get(id));
  return families.every((house, index) => house && (members.has(options[index]) || !excluded.has(options[index])))
    && new Set(families.map((house) => normalize(houseLabel(house!)[0]))).size === 3;
}

export function optionsFor(catalog: Catalog, characterId: number | undefined): number[] {
  const members = characterId === undefined ? undefined : catalog.memberships.get(characterId);
  if (!members?.size) return [];
  const matches = shuffle([...members]);
  const answer = matches.find((id) => catalog.art.sigils[id]) ?? matches[0];
  const excluded = unavailableDistractors(catalog, members);
  const others = shuffle(catalog.houses.map((house) => resourceId(house.url))).filter((id) => !catalog.art.sigils[id]);
  const choices = [answer];
  const names = new Set([normalize(houseLabel(catalog.housesById.get(answer)!)[0])]);
  for (const id of [...shuffle(catalog.sigilIds), ...others]) {
    if (choices.length === 3) break;
    if (excluded.has(id)) continue;
    const name = normalize(houseLabel(catalog.housesById.get(id)!)[0]);
    if (names.has(name)) continue;
    choices.push(id);
    names.add(name);
  }
  return shuffle(choices);
}

export function newSession(catalog: Catalog, opening = false): Session {
  const ids = shuffle(catalog.portraitIds);
  const first = 1303;
  const initialOptions = [362, 378, 229];
  const members = catalog.memberships.get(first);
  if (opening && ids.includes(first) && members && allowedOptions(catalog, members, initialOptions)) {
    ids.splice(ids.indexOf(first), 1);
    ids.unshift(first);
    return { ids, index: 0, options: initialOptions, answers: [], choice: null };
  }
  return { ids, index: 0, options: optionsFor(catalog, ids[0]), answers: [], choice: null };
}

export function restoreSession(value: unknown, catalog: Catalog): Session | null {
  try {
    const session = value as Session;
    const pool = new Set(catalog.portraitIds);
    if (!Array.isArray(session.ids) || session.ids.length !== pool.size
        || new Set(session.ids).size !== pool.size || !session.ids.every((id) => pool.has(id))
        || !Number.isInteger(session.index) || session.index < 0 || session.index > session.ids.length
        || !Array.isArray(session.answers) || !session.answers.every((answer) => typeof answer === 'boolean')
        || session.answers.length !== session.index + Number(session.choice !== null)) return null;

    const members = catalog.memberships.get(session.ids[session.index]);
    if (!members) return session.options?.length === 0 && session.choice === null ? session : null;
    if (!Array.isArray(session.options)) return null;
    if (session.choice !== null && (!session.options.includes(session.choice)
        || session.answers[session.index] !== members.has(session.choice))) return null;
    if (allowedOptions(catalog, members, session.options)) return session;

    // Keep the score from older saves while replacing a round that used looser answer rules.
    const index = session.index + Number(session.choice !== null);
    return { ...session, index, choice: null, options: optionsFor(catalog, session.ids[index]) };
  } catch {
    return null;
  }
}
