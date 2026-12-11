import { Catalog, resourceId } from './catalog';

export type Mode = 'portraits' | 'all';

export interface Session {
  ids: number[];
  index: number;
  options: number[];
  answers: boolean[];
  choice: number | null;
}

export function shuffle<T>(items: readonly T[]): T[] {
  const shuffled = [...items];
  for (let index = shuffled.length - 1; index > 0; index--) {
    const other = Math.floor(Math.random() * (index + 1));
    [shuffled[index], shuffled[other]] = [shuffled[other], shuffled[index]];
  }
  return shuffled;
}

export function optionsFor(catalog: Catalog, characterId: number): number[] {
  const memberships = catalog.memberships.get(characterId);
  if (!memberships) return [];
  const matches = shuffle([...memberships]);
  const answer = matches.find((id) => catalog.art.sigils[id]) ?? matches[0];
  const correct = catalog.housesById.get(answer);
  const visibleName = correct?.name.trim().toLowerCase();
  const allowed = (id: number) => !memberships.has(id)
    && catalog.housesById.get(id)?.name.trim().toLowerCase() !== visibleName;
  const sigils = shuffle(catalog.sigilIds.filter(allowed));
  const others = shuffle(catalog.houses.filter((house) => house.coatOfArms).map((house) => resourceId(house.url))
    .filter((id) => allowed(id) && !catalog.art.sigils[id]));
  const choices = [answer];
  const names = new Set([visibleName]);
  for (const id of [...sigils, ...others]) {
    if (choices.length === 3) break;
    const name = catalog.housesById.get(id)?.name.trim().toLowerCase();
    if (names.has(name)) continue;
    choices.push(id);
    names.add(name);
  }
  return shuffle(choices);
}

export function newSession(catalog: Catalog, mode: Mode, opening = false): Session {
  const ids = shuffle(mode === 'portraits' ? catalog.portraitIds : catalog.linkedIds);
  const first = 1303;
  if (opening && mode === 'portraits' && ids.includes(first)
      && catalog.art.sigils[362] && catalog.art.sigils[229] && catalog.art.sigils[378]
      && catalog.memberships.get(first)?.has(378)
      && !catalog.memberships.get(first)?.has(362) && !catalog.memberships.get(first)?.has(229)) {
    ids.splice(ids.indexOf(first), 1);
    ids.unshift(first);
    return { ids, index: 0, options: [362, 378, 229], answers: [], choice: null };
  }
  return { ids, index: 0, options: optionsFor(catalog, ids[0]), answers: [], choice: null };
}

export function restoreSession(value: string | null, catalog: Catalog, mode: Mode): Session | null {
  if (!value) return null;
  try {
    const session: Session = JSON.parse(value);
    const pool = new Set(mode === 'portraits' ? catalog.portraitIds : catalog.linkedIds);
    if (!Array.isArray(session.ids) || session.ids.length !== pool.size
        || new Set(session.ids).size !== pool.size || !session.ids.every((id) => pool.has(id))
        || !Number.isInteger(session.index) || session.index < 0 || session.index > session.ids.length
        || !Array.isArray(session.answers) || !session.answers.every((answer) => typeof answer === 'boolean')
        || session.answers.length !== session.index + Number(session.choice !== null)) return null;

    const members = catalog.memberships.get(session.ids[session.index]);
    if (!members) return session.options?.length === 0 && session.choice === null ? session : null;
    if (session.options?.length !== 3 || new Set(session.options).size !== 3
        || !session.options.every((id) => catalog.housesById.has(id))
        || session.options.filter((id) => members.has(id)).length !== 1
        || (session.choice !== null && (!session.options.includes(session.choice)
          || session.answers[session.index] !== members.has(session.choice)))) return null;
    return session;
  } catch {
    return null;
  }
}
