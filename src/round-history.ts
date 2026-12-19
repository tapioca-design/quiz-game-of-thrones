import type { RoundAnswer } from './game';

// Store rounds separately so simultaneous finishes in two tabs keep both scores.
export const completedRoundPrefix = 'westeros.quiz.completed-round.';

export function parseCompletedRound(value: string | null): RoundAnswer[] | undefined {
  if (!value) return undefined;
  try {
    const answers: unknown = JSON.parse(value);
    if (Array.isArray(answers) && answers.length && answers.every((answer) =>
      answer && typeof answer.correct === 'boolean' &&
      (answer.houseId === undefined || (Number.isSafeInteger(answer.houseId) && answer.houseId > 0)),
    )) return answers;
  } catch {
    // An unreadable record should not prevent the remaining rounds from loading.
  }
  return undefined;
}

export function loadCompletedRounds(storage: Storage): Map<string, RoundAnswer[]> {
  const rounds = new Map<string, RoundAnswer[]>();
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index);
    if (!key?.startsWith(completedRoundPrefix)) continue;
    const round = parseCompletedRound(storage.getItem(key));
    if (round) rounds.set(key, round);
  }
  return rounds;
}

export function newCompletedRoundKey(): string {
  // getRandomValues is available over the local HTTP address used by the game.
  return completedRoundPrefix + crypto.getRandomValues(new Uint32Array(4)).join('-');
}
