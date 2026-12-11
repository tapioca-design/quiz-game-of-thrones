import { Catalog, Character, characterName, houseLabel, resourceId } from './catalog';

type RoundKind = 'characterToHouse' | 'houseToCharacter' | 'characterToCharacter';
type Question = {
  kind: RoundKind;
  options: number[];
  relation?: { label: string; answer: number };
};

export interface Session extends Question {
  ids: number[];
  index: number;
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

export function relationshipFamilies(catalog: Catalog, subject: Character, options: readonly number[]): readonly string[] {
  const family = catalog.houseFamilyNames.find((name) => quizName(subject, [name]) !== characterName(subject));
  const shared = family && options.some((id) => {
    const character = catalog.charactersById.get(id);
    return character && quizName(character, [family]) !== characterName(character);
  });
  // Hide surnames uniformly so a missing surname does not identify a relative.
  return shared ? catalog.houseFamilyNames : [];
}

export function shuffle<T>(items: readonly T[]): T[] {
  const shuffled = [...items];
  for (let index = shuffled.length - 1; index > 0; index--) {
    const other = Math.floor(Math.random() * (index + 1));
    [shuffled[index], shuffled[other]] = [shuffled[other], shuffled[index]];
  }
  return shuffled;
}

function overlordsOf(catalog: Catalog, id: number): Set<number> {
  const overlords = new Set<number>();
  let lord = resourceId(catalog.housesById.get(id)?.overlord ?? '');
  while (lord && lord !== id && !overlords.has(lord)) {
    overlords.add(lord);
    lord = resourceId(catalog.housesById.get(lord)?.overlord ?? '');
  }
  return overlords;
}

export function directHouseFor(catalog: Catalog, characterId: number): number | undefined {
  const character = catalog.charactersById.get(characterId);
  const members = catalog.memberships.get(characterId);
  if (!character || !members?.size) return undefined;
  if (members.size === 1) return members.values().next().value;

  const name = characterName(character);
  const familyMatches = [...members].filter((id) => {
    const [family] = houseLabel(catalog.housesById.get(id)!);
    return quizName(character, [family]) !== name;
  });
  const candidates = familyMatches.length ? familyMatches : [...members];
  const overlords = new Set(candidates.flatMap((id) => [...overlordsOf(catalog, id)]));
  const specific = candidates.filter((id) => !overlords.has(id));
  if (specific.length === 1) return specific[0];

  // A recorded founder distinguishes the character's own branch from its parent family.
  const founded = specific.filter((id) => resourceId(catalog.housesById.get(id)?.founder ?? '') === characterId);
  return founded.length === 1 ? founded[0] : undefined;
}

function unavailableDistractors(catalog: Catalog, members: Set<number>): Set<number> {
  const excluded = new Set(members);
  const memberNames = new Set([...members].map((id) => normalize(houseLabel(catalog.housesById.get(id)!)[0])));
  for (const id of members) {
    for (const related of catalog.cadetFamily.get(id) ?? []) excluded.add(related);
    for (const lord of overlordsOf(catalog, id)) excluded.add(lord);
  }
  for (const house of catalog.houses) {
    if (memberNames.has(normalize(houseLabel(house)[0]))) excluded.add(resourceId(house.url));
  }
  return excluded;
}

function isCharacterDistractor(catalog: Catalog, candidate: number, houseId: number): boolean {
  if (!catalog.portraitIds.includes(candidate) || directHouseFor(catalog, candidate) === undefined) return false;
  const family = normalize(houseLabel(catalog.housesById.get(houseId)!)[0]);
  for (const linked of catalog.memberships.get(candidate) ?? []) {
    if (linked === houseId || catalog.cadetFamily.get(linked)?.has(houseId) || overlordsOf(catalog, linked).has(houseId)
        || normalize(houseLabel(catalog.housesById.get(linked)!)[0]) === family) return false;
  }
  return true;
}

function characterOptionName(catalog: Catalog, id: number): string {
  return normalize(quizName(catalog.charactersById.get(id)!, catalog.houseFamilyNames));
}

function relationshipOptions(catalog: Catalog, characterId: number): Question | null {
  const relationships = catalog.characterRelations.get(characterId) ?? [];
  const related = new Set(relationships.map(({ character }) => resourceId(character.url)));
  const photos = new Set(catalog.photoIds);
  const subjectName = characterOptionName(catalog, characterId);
  const match = shuffle(relationships).find(({ character }) => photos.has(resourceId(character.url))
    && characterOptionName(catalog, resourceId(character.url)) !== subjectName);
  if (!match) return null;
  const answer = resourceId(match.character.url);
  const choices = [answer];
  const names = new Set([characterOptionName(catalog, answer), subjectName]);
  for (const id of shuffle(catalog.photoIds)) {
    if (id === characterId || related.has(id)) continue;
    const name = characterOptionName(catalog, id);
    if (names.has(name)) continue;
    names.add(name);
    choices.push(id);
    if (choices.length === 3) return { kind: 'characterToCharacter', options: shuffle(choices), relation: { label: match.label, answer } };
  }
  return null;
}

function allowedOptions(catalog: Catalog, characterId: number, { kind, options, relation }: Question): boolean {
  if (options.length !== 3 || new Set(options).size !== 3) return false;
  if (kind === 'characterToCharacter') {
    const links = catalog.characterRelations.get(characterId) ?? [];
    const related = new Set(links.map(({ character }) => resourceId(character.url)));
    return !!relation && options.includes(relation.answer)
      && links.some((link) => link.label === relation.label && resourceId(link.character.url) === relation.answer)
      && options.every((id) => catalog.photoIds.includes(id) && id !== characterId && (id === relation.answer || !related.has(id)))
      && new Set([...options, characterId].map((id) => characterOptionName(catalog, id))).size === 4;
  }
  const houseId = directHouseFor(catalog, characterId);
  if (houseId === undefined) return false;
  if (kind === 'houseToCharacter') {
    return options.includes(characterId)
      && options.every((id) => id === characterId || isCharacterDistractor(catalog, id, houseId))
      && new Set(options.map((id) => characterOptionName(catalog, id))).size === 3;
  }
  const members = catalog.memberships.get(characterId);
  if (!members || !options.includes(houseId)) return false;
  const excluded = unavailableDistractors(catalog, members);
  const families = options.map((id) => catalog.housesById.get(id));
  return families.every((house, index) => house && (options[index] === houseId || !excluded.has(options[index])))
    && new Set(families.map((house) => normalize(houseLabel(house!)[0]))).size === 3;
}

function houseOptions(catalog: Catalog, characterId: number, answer: number): number[] {
  const members = catalog.memberships.get(characterId);
  if (!members) return [];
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

export function questionFor(catalog: Catalog, characterId: number | undefined): Question {
  const houseId = characterId === undefined ? undefined : directHouseFor(catalog, characterId);
  if (characterId === undefined || houseId === undefined) return { kind: 'characterToHouse', options: [], relation: undefined };
  const roll = Math.random();
  if (roll < 1 / 3) {
    const question = relationshipOptions(catalog, characterId);
    if (question) return question;
  }
  if (roll < 2 / 3) {
    const choices = [characterId];
    const names = new Set([characterOptionName(catalog, characterId)]);
    for (const id of shuffle(catalog.portraitIds)) {
      if (!isCharacterDistractor(catalog, id, houseId)) continue;
      const name = characterOptionName(catalog, id);
      if (names.has(name)) continue;
      names.add(name);
      choices.push(id);
      if (choices.length === 3) return { kind: 'houseToCharacter', options: shuffle(choices), relation: undefined };
    }
  }
  return { kind: 'characterToHouse', options: houseOptions(catalog, characterId, houseId), relation: undefined };
}

export function answerFor(catalog: Catalog, characterId: number, question: Question): number | undefined {
  if (question.kind === 'houseToCharacter') return characterId;
  if (question.kind === 'characterToCharacter') return question.relation?.answer;
  return directHouseFor(catalog, characterId);
}

function playableCharacters(catalog: Catalog): number[] {
  return catalog.portraitIds.filter((id) => directHouseFor(catalog, id) !== undefined);
}

export function newSession(catalog: Catalog, opening = false): Session {
  const ids = shuffle(playableCharacters(catalog));
  const first = 1303;
  const initial: Question = { kind: 'characterToHouse', options: [362, 378, 229] };
  if (opening && ids.includes(first) && allowedOptions(catalog, first, initial)) {
    ids.splice(ids.indexOf(first), 1);
    ids.unshift(first);
    return { ids, index: 0, ...initial, answers: [], choice: null };
  }
  return { ids, index: 0, ...questionFor(catalog, ids[0]), answers: [], choice: null };
}

export function restoreSession(value: unknown, catalog: Catalog): Session | null {
  try {
    const session = value as Session;
    if (!Array.isArray(session.ids) || new Set(session.ids).size !== session.ids.length
        || !session.ids.every(Number.isInteger)
        || !Number.isInteger(session.index) || session.index < 0 || session.index > session.ids.length
        || !Array.isArray(session.answers) || !session.answers.every((answer) => typeof answer === 'boolean')
        || session.answers.length !== session.index + Number(session.choice !== null)
        || !Array.isArray(session.options)) return null;
    if (session.choice !== null && (!Number.isInteger(session.choice)
        || !session.ids[session.index] || !session.options.includes(session.choice))) return null;
    const savedKind = (value as { kind?: string }).kind;
    const kind = savedKind === 'house' || savedKind === undefined ? 'characterToHouse'
      : savedKind === 'character' ? 'houseToCharacter' : savedKind;
    if (kind !== 'characterToHouse' && kind !== 'houseToCharacter' && kind !== 'characterToCharacter') return null;

    const pool = new Set(playableCharacters(catalog));
    const seen = new Set(session.ids);
    const ids = [...session.ids.filter((id) => pool.has(id)), ...shuffle([...pool].filter((id) => !seen.has(id)))];
    const answers = session.answers.filter((_, index) => pool.has(session.ids[index]));
    const currentId = session.ids[session.index];
    const question: Question = { ...session, kind };
    if (pool.has(currentId) && allowedOptions(catalog, currentId, question)) {
      const correct = session.choice === answerFor(catalog, currentId, question);
      if (session.choice !== null && session.answers[session.index] !== correct) return null;
      return { ...session, kind, ids, answers, index: answers.length - Number(session.choice !== null) };
    }

    // Replay the current round if it was saved with outdated choices.
    if (pool.has(currentId) && session.choice !== null) answers.pop();
    const index = answers.length;
    return { ids, answers, index, choice: null, ...questionFor(catalog, ids[index]) };
  } catch {
    return null;
  }
}
