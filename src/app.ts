import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, effect, ElementRef, signal, untracked, viewChild } from '@angular/core';
import { Catalog, Character, House, characterName, houseDisplayName, houseLabel, houseSigil, loadCatalog, resourceId } from './catalog';
import { QuestionDeck, RoundAnswer, Session, bestKnownHouse, completedStanding, houseForAnswer, quizName, relationshipFamilies, roundStanding } from './game';
import { HouseTree } from './house-tree';
import { completedRoundPrefix, loadCompletedRounds, newCompletedRoundKey, parseCompletedRound } from './round-history';

type View = 'play' | 'characters' | 'houses' | 'tree' | 'audit' | 'info';
type AnswerChoice = { kind: 'house'; id: number; house: House } | { kind: 'character'; id: number; name: string };
const promptText = {
  characterToHouse: 'Belongs to House :',
  houseToCharacter: 'Is House of :',
  identifyCharacter: 'Who is it?',
  identifyHouse: 'What House is it ?',
};
const resultTiers = [
  { maximum: 19, name: 'horrible', message: 'Have you even watched the series?' },
  { maximum: 39, name: 'bad', message: 'You slept a bit while watching the series.' },
  { maximum: 59, name: 'average', message: 'Your knowledge is acceptable.' },
  { maximum: 79, name: 'good', message: 'Congrats, little wolf!' },
  { maximum: 100, name: 'excellent', message: 'Are you a dragon?' },
] as const;
const pageSize = 24;
const questionHistoryKey = 'westeros.quiz.question-history';
const answerHintKey = 'westeros.quiz.answer-hint-dismissed';
const advanceDelay = 9_000;
const ordinalRules = new Intl.PluralRules('en', { type: 'ordinal' });
const ordinalSuffix = { zero: 'th', one: 'st', two: 'nd', few: 'rd', many: 'th', other: 'th' };
export const APP_TITLE = 'Game of Game of thrones';

@Component({
  selector: 'app-root',
  templateUrl: './app.html',
  imports: [HouseTree, NgTemplateOutlet],
  host: {
    '(click)': 'openArchive($event)',
    '(window:hashchange)': 'routeChanged()',
    '(window:storage)': 'storedRoundChanged($event)',
    '(window:keydown)': 'keyPressed($event)',
  },
})
export class App {
  protected readonly appTitle = APP_TITLE;
  protected readonly imagePreview = signal<{ path: string; alt: string } | null>(null);
  private readonly previewDialog = viewChild.required<ElementRef<HTMLDialogElement>>('previewDialog');
  protected readonly catalog = signal<Catalog | null>(null);
  protected readonly failed = signal(false);
  protected readonly route = signal(this.readRoute());
  private readonly untilNext = signal(advanceDelay);
  protected readonly advanceProgress = computed(() => 100 * (advanceDelay - this.untilNext()) / advanceDelay);
  protected readonly session = signal<Session | null>(null);
  private readonly completedRounds = signal(new Map<string, RoundAnswer[]>());
  protected readonly questionSteps = computed(() =>
    Array.from({ length: this.session()?.total ?? 0 }, (_, index) => index + 1));
  protected readonly search = signal('');
  protected readonly region = signal('');
  protected readonly page = signal(1);
  protected readonly missingImages = signal(new Set<string>());
  protected readonly restartPending = signal(false);
  protected readonly showAnswerHint = signal(false);
  protected readonly canShareResult = typeof navigator.share === 'function';
  protected readonly copyStatus = signal<'idle' | 'copied' | 'manual'>('idle');
  protected readonly format = new Intl.NumberFormat('en');
  protected readonly idOf = resourceId;
  protected readonly nameOf = characterName;
  protected readonly houseLabel = houseLabel;
  protected readonly houseDisplayName = houseDisplayName;
  protected readonly nextPage = (page: number) => page + 1;
  private deck: QuestionDeck | null = null;
  private timedSession: Session | null = null;
  // Derive the prompt and choices from one session so revealing an answer updates both at once.
  protected readonly round = computed(() => {
    const data = this.catalog();
    const session = this.session();
    const question = session?.question;
    if (!data || !session || !question) return null;
    const { answer, kind } = question;
    const character = 'characterId' in question ? data.charactersById.get(question.characterId) : undefined;
    const house = 'houseId' in question ? data.housesById.get(question.houseId) : undefined;
    const textOnly = kind === 'identifyCharacter' || kind === 'identifyHouse';
    const houseChoices = kind === 'characterToHouse' || kind === 'identifyHouse';
    // Restore full surnames on reveal. Identification choices always need full names.
    const families = session.choice !== null || textOnly ? []
      : kind === 'characterToCharacter' && character ? relationshipFamilies(data, character, question.options)
      : data.houseFamilyNames;
    const subject = kind === 'houseToCharacter' || kind === 'identifyHouse'
      ? house && { kind: 'house' as const, house }
      : character && { kind: 'character' as const, id: resourceId(character.url), name: quizName(character, families) };
    if (!subject) return null;

    const choices = question.options.flatMap<AnswerChoice>((candidate) => {
      if (houseChoices) {
        const option = data.housesById.get(candidate);
        return option ? [{ kind: 'house', id: candidate, house: option }] : [];
      }
      const option = data.charactersById.get(candidate);
      return option ? [{ kind: 'character', id: candidate, name: quizName(option, families) }] : [];
    });
    const prompt = question.kind === 'characterToCharacter' ? question.label + ' …' : promptText[question.kind];
    return { kind, subject, answer, choices, prompt, houseChoices, textOnly };
  });

  // Reveal a short set of links for the subject after grading, prioritizing characters with portraits.
  protected readonly roundRelations = computed(() => {
    const data = this.catalog();
    const round = this.round();
    const session = this.session();
    if (!data || !round || session?.choice == null) return [];
    const { subject } = round;
    if (subject.kind === 'character') {
      return (data.characterRelations.get(subject.id) ?? []).flatMap(({ label, character, family }) => {
        const id = resourceId(character.url);
        if (round.kind === 'characterToCharacter' && id === round.answer) return [];
        return [{
          label, name: characterName(character), link: `#characters/${id}`, path: this.portrait(id),
          sigil: false, family, characterId: id,
        }];
      }).sort((a, b) => Number(!!b.path) - Number(!!a.path) || Number(a.family) - Number(b.family)).slice(0, 2);
    }

    const houseId = resourceId(subject.house.url);
    const lordId = resourceId(subject.house.overlord);
    const lord = data.vassals.get(lordId)?.has(houseId) ? data.housesById.get(lordId) : undefined;
    const lesser = data.vassals.get(houseId)?.values().next().value;
    const vassal = lesser === undefined ? undefined : data.housesById.get(lesser);
    const relationships = [
      { label: 'Is Vassal of', house: lord },
      { label: 'Is Suzerain of', house: vassal },
    ];
    return relationships.flatMap(({ label, house }) => {
      if (!house) return [];
      const id = resourceId(house.url);
      const crest = this.sigil(id);
      return [{
        label, name: houseDisplayName(house), link: `#houses/${id}`, path: crest?.path ?? null,
        sigil: true,
      }];
    });
  });

  protected readonly score = computed(() => {
    const session = this.session();
    const answers = session?.answers ?? [];
    const total = session?.total ?? 0;
    return { ...roundStanding(answers, total), answered: answers.length };
  });

  protected readonly overallScore = computed(() => {
    const standing = completedStanding(this.completedRounds().values());
    return {
      ...standing,
      result: resultTiers.find(({ maximum }) => (standing.percentage ?? 0) <= maximum) ?? resultTiers[0],
    };
  });

  protected readonly playProgress = computed(() => {
    const overall = this.overallScore();
    const session = this.session();
    const active = session?.question && session.answers.length < session.total ? session : null;
    const current = active ? this.score() : null;
    // The last answer is already in the saved round. Count only unfinished answers here.
    const answered = overall.answers.length + (current?.answered ?? 0);
    const correct = overall.correct + (current?.correct ?? 0);
    return {
      active: active !== null,
      question: answered + Number(active?.choice === null),
      round: overall.rounds + Number(active !== null),
      percentage: answered ? Math.round(100 * correct / answered) : null,
      level: current?.level ?? overall.level,
    };
  });

  protected ordinal(value: number): string {
    return value + ordinalSuffix[ordinalRules.select(value)];
  }

  protected readonly bestHouse = computed(() => {
    const catalog = this.catalog();
    return catalog ? bestKnownHouse(catalog, this.overallScore().answers) : undefined;
  });

  // Share the result as plain text so it works independently of the local server address.
  protected readonly shareText = computed(() => {
    const { percentage, level, highestLevel, result } = this.overallScore();
    if (percentage === null) return APP_TITLE;
    const house = this.bestHouse();
    const lines = [APP_TITLE, `Overall success: ${percentage}%`, result.message];
    if (level !== highestLevel) lines.push(`Overall level: ${level}`);
    lines.push(`Highest level reached: ${highestLevel}`);
    if (house) lines.push(`House you know best: ${houseDisplayName(house)}`);
    return lines.join('\n');
  });

  // Networks without a text composer use the clipboard so the local address stays private.
  protected readonly socialShareLinks = computed(() => {
    const text = encodeURIComponent(this.shareText());
    return [
      { id: 'whatsapp', name: 'WhatsApp', href: `https://wa.me/?text=${text}` },
      { id: 'facebook', name: 'Facebook', href: 'https://www.facebook.com/', copyFirst: true },
      { id: 'x', name: 'X', href: `https://x.com/intent/tweet?text=${text}` },
      { id: 'instagram', name: 'Instagram', href: 'https://www.instagram.com/direct/inbox/', copyFirst: true },
      { id: 'tiktok', name: 'TikTok', href: 'https://www.tiktok.com/', copyFirst: true },
      { id: 'mail', name: 'Mail', href: `mailto:?subject=${encodeURIComponent(APP_TITLE)}&body=${text}` },
    ];
  });

  protected readonly regions = computed(() => [
    ...new Set(this.catalog()?.houses.map((house) => house.region).filter(Boolean)),
  ].sort());
  protected readonly characters = computed(() => {
    const query = this.search().trim().toLowerCase();
    return (this.catalog()?.characters ?? []).filter((character) =>
      !query || [character.name, ...character.aliases, ...character.playedBy]
        .some((term) => term.toLowerCase().includes(query)));
  });
  protected readonly houses = computed(() => {
    const query = this.search().trim().toLowerCase();
    const region = this.region();
    return (this.catalog()?.houses ?? []).filter((house) =>
      (!region || house.region === region)
      && (!query || [house.name, house.region, ...house.seats].some((term) => term.toLowerCase().includes(query))));
  });
  protected readonly visibleCharacters = computed(() => this.characters().slice(0, pageSize * this.page()));
  protected readonly visibleHouses = computed(() => this.houses().slice(0, pageSize * this.page()));

  // Resolve audit IDs to archive names at display time using the matching local snapshot.
  protected readonly auditGroups = computed(() => {
    const data = this.catalog();
    if (!data) return [];
    const audit = data.audit;
    const name = (entity: 'characters' | 'houses', id: number) => this.entryName(entity, id);
    const character = (id: number) => name('characters', id);
    const house = (id: number) => name('houses', id);
    return [
      {
        title: 'Parent cycles',
        rows: audit.parentCycles.map((cycle) => cycle.map((edge) => `${character(edge.from)} → ${character(edge.to)}`).join(' · ')),
      },
      {
        title: 'Overlord cycles',
        rows: audit.overlordCycles.map((cycle) => cycle.map((edge) => `${house(edge.from)} → ${house(edge.to)}`).join(' · ')),
      },
      {
        title: 'Spouse links that point elsewhere',
        rows: audit.spouseAsymmetries.map((edge) => `${character(edge.from)} → ${character(edge.to)}${edge.toSpouse ? ` → ${character(edge.toSpouse)}` : ' (no spouse recorded)'}`),
      },
      {
        title: 'Parent role mismatches',
        rows: audit.parentRoleMismatches.map((edge) => `${character(edge.from)} lists ${character(edge.to)} as ${edge.field} (${edge.gender})`),
      },
      { title: 'Self-referencing spouse links', rows: audit.selfSpouses.map(character) },
      {
        title: 'Broken character or house references',
        rows: audit.brokenReferences.map((edge) => `${name(edge.entity, edge.from)} · ${edge.field} · ${edge.value}`),
      },
      {
        title: 'Duplicate references',
        rows: audit.duplicateLinks.map((edge) => `${name(edge.entity, edge.from)} · ${edge.field} · ${edge.value}`),
      },
      {
        title: 'Disagreements between allegiances and sworn members',
        rows: audit.membershipMismatches.map((edge) => `${character(edge.character)} · ${house(edge.house)} · missing from ${edge.missing}`),
      },
      {
        title: 'Shared character names',
        rows: audit.duplicateCharacterNames.map((group) => `${group.name} · IDs ${group.ids.join(', ')}`),
      },
      {
        title: 'Shared house names',
        rows: audit.duplicateHouseNames.map((group) => group.ids.map(house).join(' · ')),
      },
    ];
  });

  constructor() {
    // Pausing the reveal keeps its remaining time. A new session starts a fresh countdown.
    effect((onCleanup) => {
      const session = this.session();
      if (session !== this.timedSession) {
        this.timedSession = session;
        this.untilNext.set(advanceDelay);
      }
      if (!session || session.choice === null || this.route().view !== 'play' || this.restartPending() || this.imagePreview()) return;
      const remaining = untracked(this.untilNext);
      const deadline = performance.now() + remaining;
      const ticker = window.setInterval(() => {
        this.untilNext.set(Math.max(0, deadline - performance.now()));
      }, 75);
      const advance = window.setTimeout(() => {
        if (this.session() === session && this.route().view === 'play' && !this.restartPending() && !this.imagePreview()) this.next();
      }, remaining);
      onCleanup(() => {
        window.clearInterval(ticker);
        window.clearTimeout(advance);
        if (this.session() === session) this.untilNext.set(Math.max(0, deadline - performance.now()));
      });
    });
    try {
      this.completedRounds.set(loadCompletedRounds(localStorage));
    } catch {
      // The game can still build a cumulative score on this page without storage.
    }
    void this.load();
  }

  protected async load(): Promise<void> {
    this.failed.set(false);
    try {
      // Persist prompt history per tab. Refreshing the page begins a new scored round.
      const catalog = await loadCatalog();
      let history: ConstructorParameters<typeof QuestionDeck>[1];
      try {
        history = JSON.parse(sessionStorage.getItem(questionHistoryKey) ?? 'null');
      } catch {
        // Play can continue with a fresh history when storage is unavailable.
      }
      this.deck = new QuestionDeck(catalog, history);
      this.catalog.set(catalog);
      if (this.route().view === 'play') this.startRound();
    } catch (error) {
      console.error(error);
      this.failed.set(true);
    }
  }

  // Hash routes keep archive links shareable on a static server.
  private readRoute(): { view: View; id: number } {
    const [path, id] = location.hash.replace(/^#\/?/, '').split('/');
    if (path === 'characters' || path === 'houses' || path === 'tree' || path === 'audit') return { view: path, id: Number(id) || 0 };
    if (path !== 'play' && location.pathname.replace(/\/$/, '') === '/info') return { view: 'info', id: 0 };
    return { view: 'play', id: 0 };
  }

  protected openArchive(event: MouseEvent): void {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target instanceof Element ? event.target.closest('a') : null;
    const fragment = link?.getAttribute('href');
    if (!fragment?.startsWith('#')) return;
    // Keep hash navigation within the current page when the app is visited at /play or /info.
    event.preventDefault();
    location.hash = fragment;
  }

  protected routeChanged(): void {
    const next = this.readRoute();
    if (next.view !== 'play' && this.imagePreview()) this.closeImage();
    if (next.view !== this.route().view) {
      this.search.set('');
      this.region.set('');
      this.page.set(1);
    }
    this.restartPending.set(false);
    this.route.set(next);
    if (next.view === 'play' && !this.session()) this.startRound();
    window.scrollTo(0, 0);
  }

  // Keep the totals current when another tab finishes a round or clears the history.
  protected storedRoundChanged(event: StorageEvent): void {
    const { key, newValue } = event;
    if (event.storageArea !== localStorage || (key !== null && !key.startsWith(completedRoundPrefix))) return;
    if (key === null) {
      this.completedRounds.set(new Map());
      return;
    }
    const round = parseCompletedRound(newValue);
    this.completedRounds.update((previous) => {
      const updated = new Map(previous);
      if (round) updated.set(key, round);
      else updated.delete(key);
      return updated;
    });
  }

  protected keyPressed(event: KeyboardEvent): void {
    if (event.key !== 'Enter' || event.defaultPrevented || event.repeat || event.altKey || event.ctrlKey || event.metaKey
        || this.route().view !== 'play' || this.restartPending() || this.imagePreview() || this.session()?.choice == null
        || (event.target instanceof HTMLElement && event.target.closest('button, input, select, textarea, a, [contenteditable]'))) return;
    event.preventDefault();
    this.next();
  }

  protected dismissAnswerHint(): void {
    if (!this.showAnswerHint()) return;
    this.showAnswerHint.set(false);
    try {
      localStorage.setItem(answerHintKey, '1');
    } catch {
      // The hint stays dismissed on this page when storage is unavailable.
    }
  }

  protected choose(id: number): void {
    const catalog = this.catalog();
    const session = this.session();
    const question = session?.question;
    if (!catalog || !session || session.choice !== null || !question?.options.includes(id) || !this.round()) return;
    const answer = { correct: id === question.answer, houseId: houseForAnswer(catalog, question) };
    const answers = [...session.answers, answer];
    this.dismissAnswerHint();
    this.session.set({ ...session, choice: id, answers });
    if (answers.length === session.total) this.saveCompletedRound(answers);
    requestAnimationFrame(() => document.getElementById('round-feedback')?.scrollIntoView({ block: 'nearest' }));
  }

  private saveCompletedRound(answers: RoundAnswer[]): void {
    // The final answer commits the score even if the player leaves during its reveal.
    const key = newCompletedRoundKey();
    this.completedRounds.update((previous) => new Map(previous).set(key, answers));
    try {
      localStorage.setItem(key, JSON.stringify(answers));
    } catch {
      // The round still counts until this page is closed or refreshed.
    }
  }

  protected next(): void {
    const session = this.session();
    if (!session || session.choice === null) return;
    const question = session.answers.length < session.total ? this.drawQuestion() : null;
    this.session.set({ ...session, question, choice: null });
    this.focusRound();
  }

  protected openImage(path: string, alt: string): void {
    this.imagePreview.set({ path, alt });
    this.previewDialog().nativeElement.showModal();
  }

  protected closeImage(): void {
    this.previewDialog().nativeElement.close();
  }

  protected async shareResult(): Promise<void> {
    const session = this.session();
    this.copyStatus.set('idle');
    try {
      await navigator.share({ text: this.shareText() });
    } catch (error) {
      if (this.session() !== session || (error instanceof DOMException && error.name === 'AbortError')) return;
      this.copyStatus.set('manual');
    }
  }

  protected async copyResult(): Promise<void> {
    const session = this.session();
    const text = this.shareText();
    let copied = false;
    try {
      if (navigator.clipboard) {
        await navigator.clipboard.writeText(text);
        copied = true;
      }
    } catch {
      // Clipboard permissions can vary by browser and origin.
    }
    if (this.session() !== session) return;
    this.copyStatus.set(copied || this.copyFromPage(text) ? 'copied' : 'manual');
  }

  // The quiz also runs over HTTP on a local network, where the Clipboard API can be unavailable.
  private copyFromPage(text: string): boolean {
    const focused = document.activeElement;
    const field = document.createElement('textarea');
    field.value = text;
    field.readOnly = true;
    field.tabIndex = -1;
    field.className = 'share-copy-buffer';
    document.body.append(field);
    try {
      field.focus({ preventScroll: true });
      field.select();
      field.setSelectionRange(0, text.length);
      return document.execCommand('copy');
    } catch {
      return false;
    } finally {
      field.remove();
      if (focused instanceof HTMLElement) focused.focus({ preventScroll: true });
    }
  }

  protected restart(): void {
    this.restartPending.set(false);
    this.startRound();
    this.focusRound();
  }

  private startRound(): void {
    if (!this.deck) return;
    this.copyStatus.set('idle');
    const question = this.drawQuestion();
    let showHint = !!question && this.session() === null && this.completedRounds().size === 0;
    if (showHint) {
      // Honor dismissals from this browser and from tabs using the previous storage key.
      try {
        showHint = localStorage.getItem(answerHintKey) === null && sessionStorage.getItem(answerHintKey) === null;
      } catch {
        // When storage is unavailable, the first round on this page still gets the hint.
      }
    }
    this.showAnswerHint.set(showHint);
    this.session.set({ total: this.deck.roundSize, question, answers: [], choice: null });
  }

  private drawQuestion(): Session['question'] {
    const deck = this.deck;
    if (!deck) return null;
    const question = deck.draw();
    if (question) {
      try {
        sessionStorage.setItem(questionHistoryKey, JSON.stringify(deck.history));
      } catch {
        // The current page still avoids repeats when storage is unavailable.
      }
    }
    return question;
  }

  private focusRound(): void {
    requestAnimationFrame(() => {
      window.scrollTo(0, 0);
      document.getElementById('round-heading')?.focus({ preventScroll: true });
    });
  }

  protected searchFor(value: string): void {
    this.search.set(value);
    this.page.set(1);
  }

  protected setRegion(value: string): void {
    this.region.set(value);
    this.page.set(1);
  }

  // Use the face crop for quiz tiles and fall back to the original if the crop fails.
  protected portrait(id: number): string | null {
    const art = this.catalog()?.art.portraits[id];
    if (art?.kind !== 'photo') return null;
    const missing = this.missingImages();
    if (art.croppedPath && !missing.has(art.croppedPath)) return art.croppedPath;
    return missing.has(art.path) ? null : art.path;
  }

  protected sigil(id: number) {
    const catalog = this.catalog();
    return catalog ? houseSigil(catalog, id, this.missingImages()) : null;
  }

  protected characterCrest(id?: number | null): { path: string; house: string } | null {
    if (id == null) return null;
    for (const house of this.houseLinks(id)) {
      const crest = this.sigil(resourceId(house.url));
      if (crest) return { path: crest.path, house: house.name };
    }
    return null;
  }

  protected imageFailed(path: string): void {
    this.missingImages.update((paths) => new Set(paths).add(path));
  }

  protected houseLinks(id: number): House[] {
    const data = this.catalog();
    if (!data) return [];
    return [...data.memberships.get(id) ?? []].flatMap((houseId) => {
      const house = data.housesById.get(houseId);
      return house ? [house] : [];
    });
  }

  protected entryName(entity: 'characters' | 'houses', id: number): string {
    const data = this.catalog();
    if (entity === 'characters') {
      const character = data?.charactersById.get(id);
      return character ? `${characterName(character)} (#${id})` : `Character #${id}`;
    }
    const house = data?.housesById.get(id);
    return house ? `${house.name.replace(/\s+/g, ' ')} (#${id})` : `House #${id}`;
  }

  protected characterRef(url: string): Character | undefined {
    return this.catalog()?.charactersById.get(resourceId(url));
  }
}
