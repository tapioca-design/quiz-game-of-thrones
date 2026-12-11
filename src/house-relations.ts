import { resourceId } from './catalog';
import type { Audit, House } from './catalog';

export type Hierarchy = 'cadet' | 'overlord';

export interface HouseNode {
  house: House;
  children: HouseNode[];
}

export function buildHouseRelations(houses: Map<number, House>, audit: Audit) {
  const cadet = new Map<number, Set<number>>();
  const overlord = new Map<number, Set<number>>();
  const family = new Map<number, Set<number>>();

  function link(graph: Map<number, Set<number>>, from: number, to: number) {
    if (!houses.has(from) || !houses.has(to)) return;
    const children = graph.get(from) ?? new Set<number>();
    children.add(to);
    graph.set(from, children);
  }

  for (const [id, house] of houses) {
    link(overlord, resourceId(house.overlord), id);
    for (const url of house.cadetBranches) {
      const child = resourceId(url);
      link(cadet, id, child);
      link(family, id, child);
      link(family, child, id);
    }
  }

  const cadetFamily = new Map<number, Set<number>>();
  for (const root of family.keys()) {
    if (cadetFamily.has(root)) continue;
    const related = new Set([root]);
    for (const id of related) {
      for (const connection of family.get(id) ?? []) related.add(connection);
    }
    for (const id of related) cadetFamily.set(id, related);
  }

  function forest(graph: Map<number, Set<number>>, cycles: Audit['cadetBranchCycles'], reversed = false): HouseNode[] {
    for (const cycle of cycles) {
      for (const { from, to } of cycle) {
        graph.get(reversed ? to : from)?.delete(reversed ? from : to);
      }
    }
    const childIds = new Set([...graph.values()].flatMap((children) => [...children]));
    const sortHouses = (a: number, b: number) => houses.get(a)!.name.localeCompare(houses.get(b)!.name);
    function node(id: number): HouseNode {
      const ids = [...graph.get(id) ?? []].sort(sortHouses);
      return { house: houses.get(id)!, children: ids.map(node) };
    }
    return [...graph.keys()]
      .filter((id) => graph.get(id)!.size && !childIds.has(id))
      .sort(sortHouses)
      .map(node);
  }

  const trees = {
    cadet: forest(cadet, audit.cadetBranchCycles),
    overlord: forest(overlord, audit.overlordCycles, true),
  };
  const houseParents = new Map<number, Set<number>>();
  for (const graph of [cadet, overlord]) {
    for (const [parent, children] of graph) {
      for (const child of children) link(houseParents, child, parent);
    }
  }
  return { cadetFamily, houseParents, vassals: overlord, trees };
}
