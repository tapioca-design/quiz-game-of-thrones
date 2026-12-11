import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, effect, ElementRef, HostListener, signal, untracked, viewChild } from '@angular/core';
import { Catalog, Character, House, characterName, houseLabel, houseSigil, loadCatalog, resourceId } from './catalog';
import { Session, answerFor, directHouseFor, newSession, questionFor, quizName, relationshipFamilies, restoreSession } from './game';
import { HouseTree } from './house-tree';

type View = 'play' | 'characters' | 'houses' | 'tree' | 'audit';
type AnswerChoice = { kind: 'house'; id: number; house: House } | { kind: 'character'; id: number; name: string };
const pageSize = 24;
const storageKey = 'westeros.quiz.v1';
// const advanceDelay = 2_000;
const advanceDelay = 20_000;
export const APP_TITLE = 'Game of Game of thrones';

@Component({
  selector: 'app-root',
  templateUrl: './app.html',
  imports: [HouseTree, NgTemplateOutlet],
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
  protected readonly search = signal('');
  protected readonly region = signal('');
  protected readonly page = signal(1);
  protected readonly missingImages = signal(new Set<string>());
  protected readonly restartPending = signal(false);
  protected readonly format = new Intl.NumberFormat('en');
  protected readonly idOf = resourceId;
  protected readonly nameOf = characterName;
  protected readonly houseLabel = houseLabel;
  protected readonly nextPage = (page: number) => page + 1;
  private timedSession: Session | null = null;
  protected readonly round = computed(() => {
    const data = this.catalog();
    const session = this.session();
    if (!data || !session) return null;
    const id = session.ids[session.index];
    const character = data.charactersById.get(id);
    const house = data.housesById.get(directHouseFor(data, id) ?? 0);
    const answer = answerFor(data, id, session);
    if (!character || !house || answer === undefined) return null;
    const families = session.kind === 'characterToCharacter'
      ? (session.choice === null ? relationshipFamilies(data, character, session.options) : [])
      : data.houseFamilyNames;
    const options = session.choice === null ? session.options : [answer];
    const choices = options.flatMap<AnswerChoice>((candidate) => {
      if (session.kind !== 'characterToHouse') {
        const option = data.charactersById.get(candidate);
        return option ? [{ kind: 'character', id: candidate, name: quizName(option, families) }] : [];
      }
      const option = data.housesById.get(candidate);
      return option ? [{ kind: 'house', id: candidate, house: option }] : [];
    });
    return { id, kind: session.kind, house, answer, name: quizName(character, families), choices };
  });

  protected readonly roundRelations = computed(() => {
    const data = this.catalog();
    const round = this.round();
    const session = this.session();
    if (!data || !round || session?.choice == null) return [];
    if (round.kind !== 'houseToCharacter') {
      return (data.characterRelations.get(round.id) ?? []).flatMap(({ label, character, family }) => {
        const id = resourceId(character.url);
        if (round.kind === 'characterToCharacter' && id === session.relation?.answer) return [];
        return [{
          label, name: characterName(character), link: `#characters/${id}`, path: this.portrait(id),
          sigil: false, imageTitle: null, family,
        }];
      }).sort((a, b) => Number(!!b.path) - Number(!!a.path) || Number(a.family) - Number(b.family)).slice(0, 2);
    }

    const houseId = resourceId(round.house.url);
    const lordId = resourceId(round.house.overlord);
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
        label, name: house.name, link: `#houses/${id}`, path: crest?.path ?? null,
        sigil: true, imageTitle: crest && crest.house !== house ? `Sigil of ${crest.house.name}` : null,
      }];
    });
  });

  protected readonly score = computed(() => {
    const session = this.session();
    const answers = session?.answers ?? [];
    const correct = answers.filter(Boolean).length;
    return {
      answered: answers.length,
      correct,
      percentage: answers.length ? Math.round(100 * correct / answers.length) : null,
      progress: session?.ids.length ? 100 * answers.length / session.ids.length : 0,
    };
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
    void this.load();
  }

  protected async load(): Promise<void> {
    this.failed.set(false);
    try {
      const catalog = await loadCatalog();
      let saved: { sessions?: { portraits?: unknown } } | null = null;
      try {
        saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
      } catch {
        // A quiz can run with storage disabled or with a corrupt save.
      }
      this.catalog.set(catalog);
      this.save(restoreSession(saved?.sessions?.portraits, catalog) ?? newSession(catalog, true));
    } catch (error) {
      console.error(error);
      this.failed.set(true);
    }
  }

  private readRoute(): { view: View; id: number } {
    const [path, id] = location.hash.replace(/^#\/?/, '').split('/');
    if (path === 'characters' || path === 'houses' || path === 'tree' || path === 'audit') return { view: path, id: Number(id) || 0 };
    return { view: 'play', id: 0 };
  }

  @HostListener('window:hashchange')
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
    window.scrollTo(0, 0);
  }

  @HostListener('window:keydown', ['$event'])
  protected keyPressed(event: KeyboardEvent): void {
    if (event.key !== 'Enter' || event.defaultPrevented || event.repeat || event.altKey || event.ctrlKey || event.metaKey
        || this.route().view !== 'play' || this.restartPending() || this.imagePreview() || this.session()?.choice == null
        || (event.target instanceof HTMLElement && event.target.closest('button, input, select, textarea, a, [contenteditable]'))) return;
    event.preventDefault();
    this.next();
  }

  protected choose(id: number): void {
    const session = this.session();
    const round = this.round();
    if (!session || session.choice !== null || !round || !session.options.includes(id)) return;
    const correct = id === round.answer;
    this.save({ ...session, choice: id, answers: [...session.answers, correct] });
    requestAnimationFrame(() => document.getElementById('round-feedback')?.scrollIntoView({ block: 'nearest' }));
  }

  protected next(): void {
    const session = this.session();
    const catalog = this.catalog();
    if (!session || !catalog || session.choice === null) return;
    const index = session.index + 1;
    this.save({ ...session, index, choice: null, ...questionFor(catalog, session.ids[index]) });
    this.focusRound();
  }

  protected openImage(path: string, alt: string): void {
    this.imagePreview.set({ path, alt });
    this.previewDialog().nativeElement.showModal();
  }

  protected closeImage(): void {
    this.previewDialog().nativeElement.close();
  }

  protected restart(): void {
    const catalog = this.catalog();
    if (!catalog) return;
    this.restartPending.set(false);
    this.save(newSession(catalog));
    this.focusRound();
  }

  private focusRound(): void {
    requestAnimationFrame(() => {
      window.scrollTo(0, 0);
      document.getElementById('round-heading')?.focus({ preventScroll: true });
    });
  }

  private save(session: Session): void {
    this.session.set(session);
    try {
      localStorage.setItem(storageKey, JSON.stringify({ sessions: { portraits: session } }));
    } catch {
      // Storage quotas or private mode may prevent persistence.
    }
  }

  protected searchFor(value: string): void {
    this.search.set(value);
    this.page.set(1);
  }

  protected setRegion(value: string): void {
    this.region.set(value);
    this.page.set(1);
  }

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

  protected imageFailed(path: string): void {
    this.missingImages.update((paths) => new Set(paths).add(path));
  }

  protected roundPortraitFailed(id: number, path: string): void {
    this.imageFailed(path);
    const catalog = this.catalog();
    const session = this.session();
    if (!catalog || !session || session.ids[session.index] !== id) return;
    if (path !== catalog.art.portraits[id]?.path) return;
    this.catalog.set({ ...catalog, portraitIds: catalog.portraitIds.filter((character) => character !== id) });
    if (session.choice !== null) {
      this.next();
      return;
    }
    const ids = session.ids.filter((character) => character !== id);
    this.save({ ...session, ids, ...questionFor(catalog, ids[session.index]) });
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
