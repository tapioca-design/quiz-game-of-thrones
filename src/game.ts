import { Catalog, Character, characterName, houseDisplayName, houseLabel, resourceId } from './catalog';

// Image identification needs just the shown record. Membership and relationship questions carry their house context.
type QuestionDetails = (
  | { kind: 'characterToHouse' | 'houseToCharacter'; characterId: number; houseId: number }
  | { kind: 'characterToCharacter'; characterId: number; houseId: number; label: string }
  | { kind: 'identifyCharacter'; characterId: number }
  | { kind: 'identifyHouse'; houseId: number }
) & { answer: number };

type QuestionType = QuestionDetails['kind'];
type Question = QuestionDetails & { options: number[] };
type Prompt = QuestionDetails & { distractors: number[] };
type NamesByKind = Record<QuestionType, ReadonlyMap<number, string>>;

// The answer log drives both the overall score and the results for each house.
export type RoundAnswer = { correct: boolean; houseId?: number };

export interface Session {
  total: number;
  question: Question | null;
  answers: RoundAnswer[];
  choice: number | null;
}

// This setting also sets the minimum spacing between repeats after a reshuffle.
export const questionsPerRound = 7;
const normalize = (name: string) => name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();

// Accuracy and progress thresholds both rise with each rank.
const nobleRanks = [
  { name: 'squire', accuracy: 0, progress: 0, minimumAnswers: 0 },
  { name: 'knight', accuracy: 40, progress: 20, minimumAnswers: 1 },
  { name: 'baron', accuracy: 60, progress: 40, minimumAnswers: 2 },
  { name: 'prince', accuracy: 70, progress: 60, minimumAnswers: 3 },
  { name: 'king', accuracy: 80, progress: 90, minimumAnswers: 4 },
] as const;

export function roundStanding(answers: readonly RoundAnswer[], total: number) {
  // Round the checkpoints down to whole questions. Minimums still apply to short rounds.
  const checkpoints = nobleRanks.map(({ progress, minimumAnswers }) =>
    Math.max(minimumAnswers, Math.floor(progress * total / 100)),
  );
  let correct = 0;
  let percentage: number | null = null;
  let level = 0;
  let highestLevel = 0;
  for (const [index, answer] of answers.entries()) {
    if (answer.correct) correct++;
    const answered = index + 1;
    const accuracy = Math.round(100 * correct / answered);
    percentage = accuracy;
    const nextRank = nobleRanks.findIndex((rank, rankIndex) =>
      answered < checkpoints[rankIndex] || accuracy < rank.accuracy,
    );
    level = nextRank === -1 ? nobleRanks.length - 1 : nextRank - 1;
    highestLevel = Math.max(highestLevel, level);
  }
  return { correct, percentage, level: nobleRanks[level].name, highestLevel: nobleRanks[highestLevel].name };
}

export function completedStanding(rounds: Iterable<readonly RoundAnswer[]>) {
  const completed = [...rounds];
  const answers = completed.flat();
  const { correct, percentage, level } = roundStanding(answers, answers.length);
  const reached = new Set([level]);

  // A strong round can set a rank record even if the overall level later falls.
  for (const round of completed) {
    reached.add(roundStanding(round, round.length).highestLevel);
  }
  const highestLevel = nobleRanks.reduce((highest, { name }) => reached.has(name) ? name : highest, level);
  return { rounds: completed.length, answers, correct, percentage, level, highestLevel };
}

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

// Resolve multiple records to the closest branch. A shared family name or founder link can break ties.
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

// Attribute each attempt to the solution's house so a wrong guess never affects a distractor's score.
export function houseForAnswer(catalog: Catalog, question: Question): number | undefined {
  switch (question.kind) {
    case 'characterToHouse':
    case 'identifyHouse':
      return question.answer;
    case 'houseToCharacter':
      return question.houseId;
    case 'characterToCharacter':
      // A relationship can point to a character with no clear house, such as a tutor.
      return directHouseFor(catalog, question.answer) ?? question.houseId;
    case 'identifyCharacter':
      return directHouseFor(catalog, question.answer);
  }
}

export function bestKnownHouse(catalog: Catalog, answers: readonly RoundAnswer[]) {
  const scores = new Map<number, { correct: number; wrong: number }>();
  for (const { correct, houseId } of answers) {
    if (houseId === undefined) continue;
    const score = scores.get(houseId) ?? { correct: 0, wrong: 0 };
    if (correct) score.correct++;
    else score.wrong++;
    scores.set(houseId, score);
  }

  // Require a correct answer. Break ties with fewer mistakes, then by house name.
  return [...scores].flatMap(([id, score]) => {
    const house = catalog.housesById.get(id);
    return house && score.correct ? [{ house, ...score }] : [];
  }).sort((a, b) =>
    b.correct - a.correct || a.wrong - b.wrong || a.house.name.localeCompare(b.house.name),
  )[0]?.house;
}

// Related or superior houses can be defensible answers, so exclude them from the membership choices.
function unavailableDistractors(catalog: Catalog, members: Set<number>, houseNames: ReadonlyMap<number, string>): Set<number> {
  const excluded = new Set(members);
  const memberNames = new Set([...members].map((id) => houseNames.get(id)));
  for (const id of members) {
    for (const related of catalog.cadetFamily.get(id) ?? []) excluded.add(related);
    for (const lord of overlordsOf(catalog, id)) excluded.add(lord);
  }
  for (const [id, name] of houseNames) {
    if (memberNames.has(name)) excluded.add(id);
  }
  return excluded;
}

function isCharacterDistractor(catalog: Catalog, candidate: number, houseId: number, houseNames: ReadonlyMap<number, string>): boolean {
  const family = houseNames.get(houseId);
  for (const linked of catalog.memberships.get(candidate) ?? []) {
    if (linked === houseId || catalog.cadetFamily.get(linked)?.has(houseId) || overlordsOf(catalog, linked).has(houseId)
        || houseNames.get(linked) === family) return false;
  }
  return true;
}

function questionPrompts(catalog: Catalog, names: NamesByKind) {
  const { characterToHouse: houseNames, houseToCharacter: characterNames } = names;
  const prompts = new Map<string, Prompt[]>();
  const playable = catalog.portraitIds.flatMap((characterId) => {
    const houseId = directHouseFor(catalog, characterId);
    return houseId === undefined ? [] : [{ characterId, houseId }];
  });
  const playableIds = playable.map(({ characterId }) => characterId);
  const houseIds = [...houseNames.keys()];
  const charactersByHouse = new Map<number, number[]>();

  function add(key: string, prompt: Prompt): void {
    const optionNames = names[prompt.kind];
    if (new Set(prompt.distractors.map((id) => optionNames.get(id))).size < 2) return;
    const variants = prompts.get(key) ?? [];
    variants.push(prompt);
    prompts.set(key, variants);
  }

  for (const { characterId, houseId } of playable) {
    const excluded = unavailableDistractors(catalog, catalog.memberships.get(characterId)!, houseNames);
    add(`character:${characterId}`, {
      kind: 'characterToHouse', characterId, houseId, answer: houseId,
      distractors: houseIds.filter((id) => !excluded.has(id)),
    });

    const subjectName = characterNames.get(characterId);
    if (catalog.art.sigils[houseId]) {
      let houseDistractors = charactersByHouse.get(houseId);
      if (!houseDistractors) {
        houseDistractors = playableIds.filter((id) => isCharacterDistractor(catalog, id, houseId, houseNames));
        charactersByHouse.set(houseId, houseDistractors);
      }
      const houseTitle = houseLabel(catalog.housesById.get(houseId)!).map(normalize).join(':');
      add(`house:${houseTitle}`, {
        kind: 'houseToCharacter', characterId, houseId, answer: characterId,
        distractors: houseDistractors.filter((id) => characterNames.get(id) !== subjectName),
      });
    }

    const relationships = catalog.characterRelations.get(characterId) ?? [];
    const related = new Set(relationships.map(({ character }) => resourceId(character.url)));
    for (const { label, character } of relationships) {
      const answer = resourceId(character.url);
      const answerName = characterNames.get(answer);
      if (!answerName || answerName === subjectName) continue;
      add(`relationship:${characterId}:${label}`, {
        kind: 'characterToCharacter', characterId, houseId, answer, label,
        distractors: catalog.photoIds.filter((id) => !related.has(id)
          && characterNames.get(id) !== subjectName && characterNames.get(id) !== answerName),
      });
    }
  }
  // Group identical displayed answers under one history key, even when the archive has several matching records.
  for (const characterId of catalog.photoIds) {
    const name = names.identifyCharacter.get(characterId);
    add(`identifyCharacter:${name}`, {
      kind: 'identifyCharacter', characterId, answer: characterId,
      distractors: catalog.photoIds.filter((id) => names.identifyCharacter.get(id) !== name),
    });
  }
  const sigilIds = [...names.identifyHouse.keys()];
  const blazons = new Map(sigilIds.map((id) => [id, normalize(catalog.housesById.get(id)!.coatOfArms.trim())]));
  for (const houseId of sigilIds) {
    const name = names.identifyHouse.get(houseId);
    const art = catalog.art.sigils[houseId];
    const blazon = blazons.get(houseId);
    add(`identifyHouse:${name}`, {
      kind: 'identifyHouse', houseId, answer: houseId,
      distractors: sigilIds.filter((id) => {
        const otherArt = catalog.art.sigils[id];
        return names.identifyHouse.get(id) !== name && otherArt.path !== art.path && otherArt.source !== art.source
          && (!blazon || blazons.get(id) !== blazon);
      }),
    });
  }
  return prompts;
}

export class QuestionDeck {
  private readonly names: NamesByKind;
  private readonly prompts: Map<string, Prompt[]>;
  private readonly seen: Set<string>;
  private readonly recent: string[];
  private readonly recentLimit: number;

  // The deck keeps prompt history across rounds while generating a fresh set of distractors for each draw.
  constructor(private readonly catalog: Catalog, history: { seen?: unknown; recent?: unknown } | null = null) {
    const characterNames = new Map(catalog.photoIds.map((id) => [
      id, normalize(quizName(catalog.charactersById.get(id)!, catalog.houseFamilyNames)),
    ]));
    this.names = {
      characterToHouse: new Map(catalog.houses.map((house) => [resourceId(house.url), normalize(houseLabel(house)[0])])),
      houseToCharacter: characterNames,
      characterToCharacter: characterNames,
      identifyCharacter: new Map(catalog.photoIds.map((id) => [id, normalize(characterName(catalog.charactersById.get(id)!))])),
      identifyHouse: new Map(catalog.houses.flatMap((house) => {
        const id = resourceId(house.url);
        return catalog.art.sigils[id] ? [[id, normalize(houseDisplayName(house))] as const] : [];
      })),
    };
    this.prompts = questionPrompts(catalog, this.names);
    this.recentLimit = Math.max(0, Math.min(questionsPerRound, this.prompts.size) - 1);
    const knownKeys = (keys: unknown): string[] => Array.isArray(keys)
      ? keys.filter((key): key is string => typeof key === 'string' && this.prompts.has(key)) : [];
    this.seen = new Set(knownKeys(history?.seen));
    const recent = knownKeys(history?.recent);
    this.recent = recent.slice(Math.max(0, recent.length - this.recentLimit));
  }

  get roundSize(): number {
    return Math.min(questionsPerRound, this.prompts.size);
  }

  get history(): { seen: string[]; recent: string[] } {
    return { seen: [...this.seen], recent: [...this.recent] };
  }

  draw(): Question | null {
    if (!this.prompts.size) return null;
    if (this.seen.size === this.prompts.size) this.seen.clear();
    const unseen = [...this.prompts.keys()].filter((key) => !this.seen.has(key));
    // Across a reshuffle, leave enough space between repeats for a full round.
    const available = unseen.filter((key) => !this.recent.includes(key));
    const eligible = available.length ? available : unseen;
    const last = this.recent.at(-1);
    const lastKind = last ? this.prompts.get(last)?.[0]?.kind : undefined;
    // Keep the existing no-repeat guarantees and vary the type whenever the eligible deck allows it.
    const differentKinds = eligible.filter((key) => this.prompts.get(key)?.[0]?.kind !== lastKind);
    const keys = differentKinds.length ? differentKinds : eligible;
    const key = keys[Math.floor(Math.random() * keys.length)];
    const variants = this.prompts.get(key)!;
    const { distractors, ...prompt } = variants[Math.floor(Math.random() * variants.length)];

    const candidates = shuffle(distractors);
    if (prompt.kind === 'characterToHouse') candidates.sort((a, b) => Number(!!this.catalog.art.sigils[b]) - Number(!!this.catalog.art.sigils[a]));
    const names = this.names[prompt.kind];
    const options = [prompt.answer];
    const usedNames = new Set([names.get(prompt.answer)]);
    for (const id of candidates) {
      const name = names.get(id);
      if (usedNames.has(name)) continue;
      options.push(id);
      usedNames.add(name);
      if (options.length === 3) break;
    }

    this.seen.add(key);
    this.recent.push(key);
    if (this.recent.length > this.recentLimit) this.recent.shift();
    return { ...prompt, options: shuffle(options) };
  }
}
