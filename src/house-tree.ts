import { Component, computed, ElementRef, input, output, signal, viewChild } from '@angular/core';
import { Catalog, House, houseSigil, resourceId } from './catalog';
import type { Hierarchy, HouseNode } from './house-relations';

interface Dot {
  key: number;
  house: House;
  depth: number;
  y: number;
  children: Dot[];
}

@Component({
  selector: 'app-house-tree',
  templateUrl: './house-tree.html',
})
export class HouseTree {
  readonly catalog = input.required<Catalog>();
  readonly missingImages = input.required<ReadonlySet<string>>();
  readonly sigilFailed = output<string>();

  protected readonly kind = signal<Hierarchy>('cadet');
  private readonly selectedRoot = signal(0);
  private readonly selectedDot = signal(0);
  private readonly previewDot = signal<number | null>(null);
  private readonly viewport = viewChild<ElementRef<HTMLElement>>('viewport');
  protected readonly idOf = resourceId;

  protected readonly roots = computed(() => this.catalog().trees[this.kind()]);
  // Every branch with descendants can be selected as the root of a smaller diagram.
  protected readonly subtrees = computed(() => {
    const branches = new Map<number, HouseNode>();
    function collect(nodes: HouseNode[]) {
      for (const node of nodes) {
        if (!node.children.length) continue;
        const id = resourceId(node.house.url);
        if (branches.has(id)) continue;
        branches.set(id, node);
        collect(node.children);
      }
    }
    collect(this.roots());
    return branches;
  });
  protected readonly nestedRoots = computed(() => {
    const roots = new Set(this.roots().map((node) => resourceId(node.house.url)));
    return [...this.subtrees()].filter(([id]) => !roots.has(id)).map(([, node]) => node)
      .sort((a, b) => a.house.name.localeCompare(b.house.name));
  });

  protected readonly diagram = computed(() => {
    const roots = this.roots();
    const root = this.subtrees().get(this.selectedRoot())
      ?? roots.find((node) => node.children.some((child) => child.children.length))
      ?? roots[0];
    if (!root) return null;

    const dots: Dot[] = [];
    const row = 35;
    const column = 56;
    // Parent-first order gives each dot a stable keyboard tab position within the selected tree.
    function layout(node: HouseNode, depth: number): Dot {
      const key = dots.length;
      const dot: Dot = { key, house: node.house, depth, y: 26 + row * key, children: [] };
      dots.push(dot);
      dot.children = node.children.map((child) => layout(child, depth + 1));
      return dot;
    }
    layout(root, 0);
    const extent = Math.max(...dots.map((dot) => dot.depth)) * column;
    const width = Math.max(320, extent + 64);
    const left = (width - extent) / 2;
    const x = (dot: Dot) => left + column * dot.depth;
    // Draw one vertical connector per parent so siblings share the same trunk.
    const links = dots.flatMap((parent) => {
      if (!parent.children.length) return [];
      const trunk = x(parent) + column / 2;
      const last = parent.children[parent.children.length - 1];
      return [
        `M${x(parent)} ${parent.y}H${trunk}V${last.y}`,
        ...parent.children.map((child) => `M${trunk} ${child.y}H${x(child)}`),
      ];
    });
    return {
      root,
      width,
      height: dots[dots.length - 1].y + 27,
      dots: dots.map((dot) => ({ ...dot, x: x(dot) })),
      links,
    };
  });

  // Pointer and keyboard previews temporarily override the clicked house.
  protected readonly visibleDot = computed(() => {
    const key = this.previewDot() ?? this.selectedDot();
    return this.diagram()?.dots[key] ?? null;
  });

  protected readonly visibleSigil = computed(() => {
    const dot = this.visibleDot();
    return dot ? houseSigil(this.catalog(), resourceId(dot.house.url), this.missingImages()) : null;
  });

  protected switchKind(kind: Hierarchy): void {
    if (this.kind() === kind) return;
    this.kind.set(kind);
    this.startAt(0);
  }

  protected startAt(id: number): void {
    this.selectedRoot.set(id);
    this.selectedDot.set(0);
    this.previewDot.set(null);
    this.viewport()?.nativeElement.scrollTo(0, 0);
  }

  protected preview(dot: number | null): void {
    this.previewDot.set(dot);
  }

  protected selectDot(key: number, event?: Event): void {
    event?.preventDefault();
    this.selectedDot.set(key);
    this.previewDot.set(null);
  }
}
