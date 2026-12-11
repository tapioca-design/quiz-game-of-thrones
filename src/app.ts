import { Component, computed, HostListener, signal } from '@angular/core';
import { Catalog, Character, House, characterName, houseLabel, loadCatalog, resourceId } from './catalog';
import { Mode, Session, newSession, optionsFor, restoreSession } from './game';

type View = 'play' | 'characters' | 'houses' | 'audit';
const pageSize = 24;
const storageKey = 'westeros.quiz.v1';

@Component({
  selector: 'app-root',
  templateUrl: './app.html',
})
export class App {
  protected readonly catalog = signal<Catalog | null>(null);
  protected readonly failed = signal(false);
  protected readonly route = signal(this.readRoute());
  protected readonly mode = signal<Mode>('portraits');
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
  private readonly sessions: Partial<Record<Mode, Session>> = {};

  protected readonly round = computed(() => {
    const data = this.catalog();
    const session = this.session();
    if (!data || !session) return null;
    const id = session.ids[session.index];
    const character = data.charactersById.get(id);
    if (!character) return null;
    const houses = session.options.flatMap((houseId) => {
      const house = data.housesById.get(houseId);
      return house ? [house] : [];
    });
    const correct = houses.find((house) => data.memberships.get(id)?.has(resourceId(house.url)));
    return { id, character, houses, correct };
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
    void this.load();
  }

  protected async load(): Promise<void> {
    this.failed.set(false);
    try {
      const catalog = await loadCatalog();
      let saved: { mode?: Mode; sessions?: Partial<Record<Mode, Session>> } = {};
      try {
        saved = JSON.parse(localStorage.getItem(storageKey) ?? '{}') ?? {};
      } catch {
        // A quiz can run with storage disabled or with a corrupt save.
      }
      for (const mode of ['portraits', 'all'] as const) {
        const restored = restoreSession(JSON.stringify(saved.sessions?.[mode] ?? null), catalog, mode);
        if (restored) this.sessions[mode] = restored;
      }
      const mode = saved.mode === 'all' ? 'all' : 'portraits';
      this.catalog.set(catalog);
      this.mode.set(mode);
      this.save(this.sessions[mode] ?? newSession(catalog, mode, true));
    } catch (error) {
      console.error(error);
      this.failed.set(true);
    }
  }

  private readRoute(): { view: View; id: number } {
    const [path, id] = location.hash.replace(/^#\/?/, '').split('/');
    if (path === 'characters' || path === 'houses' || path === 'audit') return { view: path, id: Number(id) || 0 };
    return { view: 'play', id: 0 };
  }

  @HostListener('window:hashchange')
  protected routeChanged(): void {
    const next = this.readRoute();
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
    if (event.defaultPrevented || event.repeat || event.altKey || event.ctrlKey || event.metaKey
        || this.route().view !== 'play' || this.restartPending()
        || (event.target instanceof HTMLElement && event.target.closest('input, select, textarea, a, [contenteditable]'))) return;
    const session = this.session();
    if (!session || !this.round()) return;
    const key = ['1', '2', '3'].indexOf(event.key);
    if (key !== -1 && session.choice === null) {
      event.preventDefault();
      this.choose(session.options[key]);
    } else if (event.key === 'Enter' && session.choice !== null
        && (!(event.target instanceof HTMLElement) || !event.target.closest('button:not(.option)'))) {
      event.preventDefault();
      this.next();
    }
  }

  protected choose(id: number): void {
    const session = this.session();
    const round = this.round();
    if (!session || session.choice !== null || !round || !session.options.includes(id)) return;
    const correct = id === resourceId(round.correct?.url ?? '');
    this.save({ ...session, choice: id, answers: [...session.answers, correct] });
  }

  protected next(): void {
    const session = this.session();
    const catalog = this.catalog();
    if (!session || !catalog || session.choice === null) return;
    const index = session.index + 1;
    this.save({ ...session, index, choice: null, options: optionsFor(catalog, session.ids[index]) });
    requestAnimationFrame(() => document.getElementById('round-heading')?.focus({ preventScroll: true }));
  }

  protected switchMode(mode: string): void {
    const catalog = this.catalog();
    if (!catalog || (mode !== 'portraits' && mode !== 'all') || mode === this.mode()) return;
    this.restartPending.set(false);
    this.mode.set(mode);
    this.save(this.sessions[mode] ?? newSession(catalog, mode));
  }

  protected restart(): void {
    const catalog = this.catalog();
    if (!catalog) return;
    this.restartPending.set(false);
    this.save(newSession(catalog, this.mode()));
    requestAnimationFrame(() => document.getElementById('round-heading')?.focus({ preventScroll: true }));
  }

  private save(session: Session): void {
    const mode = this.mode();
    this.session.set(session);
    this.sessions[mode] = session;
    try {
      localStorage.setItem(storageKey, JSON.stringify({ mode, sessions: this.sessions }));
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
    const path = this.catalog()?.art.portraits[id]?.path;
    return path && !this.missingImages().has(path) ? path : null;
  }

  protected sigil(id: number): string | null {
    const path = this.catalog()?.art.sigils[id]?.path;
    return path && !this.missingImages().has(path) ? path : null;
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
