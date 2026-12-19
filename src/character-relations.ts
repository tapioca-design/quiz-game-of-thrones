import { resourceId } from './catalog';
import type { Audit, Character } from './catalog';

export interface CharacterRelation {
  label: string;
  character: Character;
  family: boolean;
}

// Label pairs read from the source character to the target and then in reverse.
const roleLabels = {
  ally: ['Is allied with', 'Is allied with'],
  advisorOf: ['Advised', 'Was advised by'],
  championOf: ['Championed', 'Was championed by'],
  cousin: ['Is cousin of', 'Is cousin of'],
  friend: ['Is friend of', 'Is friend of'],
  foughtAlongside: ['Fought alongside', 'Fought alongside'],
  handOf: ['Is Hand to', 'Named as Hand'],
  hosted: ['Hosted', 'Was hosted by'],
  joustedWith: ['Jousted against', 'Jousted against'],
  nursed: ['Cared for', 'Was cared for by'],
  partner: ['Is partner of', 'Is partner of'],
  protects: ['Protected', 'Was protected by'],
  refusedToVouch: ['Refused to vouch for', 'Was refused a reference by'],
  sentBy: ['Was sent by', 'Sent'],
  serves: ['Served', 'Was served by'],
  squireOf: ['Is squire to', 'Is knight to'],
  swordTeacher: ['Taught swordsmanship to', 'Learned swordsmanship from'],
  tutor: ['Tutored', 'Was tutored by'],
} as const;

export interface SupplementalRelations {
  sources: Record<string, string>;
  links: { fromId: number; toId: number; kind: keyof typeof roleLabels | 'parent' | 'sibling' | 'spouse'; source: string }[];
}

function gendered(character: Character, male: string, female: string, other: string): string {
  return character.gender === 'Male' ? male : character.gender === 'Female' ? female : other;
}

export function characterRelations(characters: Map<number, Character>, audit: Audit, supplemental: SupplementalRelations) {
  const relations = new Map<number, CharacterRelation[]>();
  const parents = new Map<number, Map<string, number>>();
  const circular = new Set(audit.parentCycles.flatMap((cycle) => cycle.map(({ from, to }) => `${from}/${to}`)));

  function add(id: number, relative: Character, label: string, family = true) {
    const existing = relations.get(id) ?? [];
    if (!existing.some((link) => link.character === relative && link.label === label)) {
      existing.push({ label, character: relative, family });
      relations.set(id, existing);
    }
  }

  // Check the merged parent graph before inserting an edge from either data source.
  function containsAncestor(id: number, target: number): boolean {
    const pending = new Set([id]);
    for (const candidate of pending) {
      if (candidate === target) return true;
      for (const related of parents.get(candidate)?.values() ?? []) pending.add(related);
    }
    return false;
  }

  function addParent(child: Character, parent: Character, role: string) {
    const childId = resourceId(child.url);
    const parentId = resourceId(parent.url);
    if (circular.has(`${childId}/${parentId}`) || containsAncestor(parentId, childId)) return;
    const known = parents.get(childId) ?? new Map<string, number>();
    if (known.has(role)) return;
    known.set(role, parentId);
    parents.set(childId, known);
    add(childId, parent, `Is ${gendered(child, 'son', 'daughter', 'child')} of`);
    add(parentId, child, `Is ${role} of`);
  }

  function spouseLabel(character: Character): string {
    return `Is ${gendered(character, 'husband', 'wife', 'spouse')} of`;
  }

  // Load API family links first so reviewed supplemental links fill gaps in those records.
  for (const [id, character] of characters) {
    for (const role of ['father', 'mother'] as const) {
      const parent = characters.get(resourceId(character[role]));
      if (parent) addParent(character, parent, role);
    }
    const partnerId = resourceId(character.spouse);
    const partner = characters.get(partnerId);
    if (partner && id !== partnerId) {
      add(id, partner, spouseLabel(character));
      add(partnerId, character, spouseLabel(partner));
    }
  }

  // A supplemental edge needs a known citation and two distinct catalog records.
  for (const { fromId, toId, kind, source } of supplemental.links) {
    const from = characters.get(fromId);
    const to = characters.get(toId);
    if (!from || !to || fromId === toId || !supplemental.sources[source]) continue;
    if (kind === 'parent') {
      addParent(to, from, gendered(from, 'father', 'mother', 'parent'));
    } else if (kind === 'spouse') {
      add(fromId, to, spouseLabel(from));
      add(toId, from, spouseLabel(to));
    } else if (kind === 'sibling') {
      add(fromId, to, `Is ${gendered(from, 'brother', 'sister', 'sibling')} of`);
      add(toId, from, `Is ${gendered(to, 'brother', 'sister', 'sibling')} of`);
    } else if (roleLabels[kind]) {
      const [label, reverse] = roleLabels[kind];
      add(fromId, to, label, kind === 'cousin');
      add(toId, from, reverse, kind === 'cousin');
    }
  }
  return relations;
}
