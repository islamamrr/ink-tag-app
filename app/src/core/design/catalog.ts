// The template catalogue: every template the Templates tab offers, grouped
// into packs and categories, with sample content for the previews. It is a
// JSON file (catalog.json) so new templates and packs can be shipped as data:
// the app reads the bundled file, and a newer one saved in its storage
// (downloaded later, for example) replaces it without an app update.
//
// An entry is either a template written in code ("builtin", templates.ts)
// with catalogue details added, or a full spec (specs.ts).

import bundled from './catalog.json';
import { type Behaviour, checkSpec, type LiveRule, specTemplate, type TemplateSpec } from './specs';
import { type TemplateDef, type Values, TEMPLATES } from './templates';

export interface CatalogCategory {
  id: string;
  title: string;
}

export interface CatalogPack {
  id: string;
  title: string;
  description: string;
  /** One short line for the Print tab's pack card. Falls back to the description. */
  tagline?: string;
  /** YYYY-MM-DD. The newest pack is the "New" shelf. */
  added: string;
  templates: string[];
}

interface BuiltinRef {
  builtin: string;
  category: string[];
  tags?: string[];
  sample?: Values;
  fills?: string;
}

export interface CatalogFile {
  version: number;
  categories: CatalogCategory[];
  packs: CatalogPack[];
  popular?: string[];
  /**
   * Look-alike templates shown as one card: the first id is the card, the
   * rest are its styles, picked on its page. Each pair is [id, style name].
   */
  styles?: [string, string][][];
  templates: (BuiltinRef | TemplateSpec)[];
}

/** One style of a template card. */
export interface CatalogStyle {
  id: string;
  name: string;
}

export interface CatalogEntry {
  id: string;
  def: TemplateDef;
  behaviour: Behaviour;
  category: string[];
  tags: string[];
  sample: Values;
  /** "You fill in: …" */
  fills: string;
  live?: LiveRule[];
  /** board: the list field holding the pictures to tap. */
  boardFrom?: string;
  firmware?: string;
}

/** Templates offered under "Start from scratch", not in the grid. */
export const SCRATCH = 'scratch';

export class Catalog {
  readonly entries: CatalogEntry[] = [];
  readonly categories: CatalogCategory[];
  readonly packs: CatalogPack[];
  readonly popular: string[];
  /** Entries that are a style of another card, by id, with their card's id. */
  private readonly styleOf = new Map<string, string>();
  private readonly stylesByCard = new Map<string, CatalogStyle[]>();
  /** Entries left out, and why (for the developer log). */
  readonly skipped: string[] = [];
  private readonly byId = new Map<string, CatalogEntry>();

  constructor(file: CatalogFile) {
    this.categories = file.categories ?? [];
    for (const t of file.templates ?? []) {
      let e: CatalogEntry | null = null;
      if ('builtin' in t) {
        const def = TEMPLATES.find((x) => x.id === t.builtin);
        if (!def) {
          this.skipped.push(`${t.builtin}: no such built-in template`);
          continue;
        }
        e = {
          id: def.id,
          def,
          behaviour: 'form',
          category: t.category ?? [],
          tags: t.tags ?? [],
          sample: resolveSample(t.sample),
          fills: t.fills ?? '',
        };
      } else {
        const why = checkSpec(t);
        if (why) {
          this.skipped.push(why);
          continue;
        }
        e = {
          id: t.id,
          def: specTemplate(t),
          behaviour: t.behaviour,
          category: t.category ?? [],
          tags: t.tags ?? [],
          sample: resolveSample(t.sample),
          fills: t.fills ?? '',
          live: t.live?.rules,
          boardFrom: t.board?.from,
          firmware: t.firmware,
        };
      }
      if (this.byId.has(e.id)) {
        this.skipped.push(`${e.id}: listed twice`);
        continue;
      }
      this.byId.set(e.id, e);
      this.entries.push(e);
    }
    this.packs = (file.packs ?? [])
      .map((p) => ({ ...p, templates: p.templates.filter((id) => this.byId.has(id)) }))
      .filter((p) => p.templates.length)
      .sort((a, b) => b.added.localeCompare(a.added));
    for (const group of file.styles ?? []) {
      const known = group.filter(([id]) => this.byId.has(id));
      if (known.length < 2) continue;
      const card = known[0][0];
      this.stylesByCard.set(card, known.map(([id, name]) => ({ id, name })));
      for (const [id] of known.slice(1)) this.styleOf.set(id, card);
    }
    this.popular = [...new Set((file.popular ?? []).filter((id) => this.byId.has(id)).map((id) => this.cardOf(id)))];
  }

  /** The card a template shows under: itself, or the card it is a style of. */
  cardOf(id: string): string {
    return this.styleOf.get(id) ?? id;
  }

  /** The styles on a template's card (itself included), or [] when it has none. */
  styles(id: string): CatalogStyle[] {
    return this.stylesByCard.get(this.cardOf(id)) ?? [];
  }

  /** How many cards the grid can show (styles count once). */
  get cardCount(): number {
    return this.list().length;
  }

  get(id: string): CatalogEntry | undefined {
    return this.byId.get(id);
  }

  /** The grid: everything but the scratch starters, optionally one category or only live ones. */
  list(filter: { category?: string; live?: boolean } = {}): CatalogEntry[] {
    return this.entries.filter(
      (e) =>
        !e.category.includes(SCRATCH) &&
        !this.styleOf.has(e.id) &&
        (!filter.category || e.category.includes(filter.category)) &&
        (!filter.live || e.behaviour === 'live'),
    );
  }

  /** The newest pack, for the "New" shelf. */
  newest(): CatalogPack | undefined {
    return this.packs[0];
  }

  pack(id: string): CatalogPack | undefined {
    return this.packs.find((p) => p.id === id);
  }

  /** Names, descriptions and tags, every word must match somewhere. */
  search(q: string): CatalogEntry[] {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    // A match on a style finds its card, once.
    const found = new Set<string>();
    for (const e of this.entries) {
      if (e.category.includes(SCRATCH)) continue;
      const hay = [e.def.title, e.def.description, ...e.tags, ...e.category].join(' ').toLowerCase();
      if (words.every((w) => hay.includes(w))) found.add(this.cardOf(e.id));
    }
    return this.list().filter((e) => found.has(e.id));
  }
}

export const BUNDLED_CATALOG = bundled as unknown as CatalogFile;

/** The bundled catalogue, or a newer valid one (e.g. downloaded), whichever is newer. */
export function pickCatalog(saved: unknown): Catalog {
  const s = saved as Partial<CatalogFile> | null;
  if (s && typeof s.version === 'number' && s.version > BUNDLED_CATALOG.version && Array.isArray(s.templates))
    return new Catalog(s as CatalogFile);
  return new Catalog(BUNDLED_CATALOG);
}

/** Live rules in words, for the live template screen. */
export const LIVE_RULES: Record<LiveRule, { label: string; detail: string }> = {
  hourly: { label: 'Every hour', detail: 'On the hour, 8:00 to 20:00' },
  quarter: { label: 'Every 15 minutes', detail: 'Shows quarter hours, 8:00 to 20:00' },
  morning: { label: 'Once a morning', detail: 'Date only, at 7:00' },
};

/** Sample dates written as "+12d" mean 12 days from today, so a countdown preview never runs past its date. */
function resolveSample(sample: Values | undefined): Values {
  const out: Values = { ...(sample ?? {}) };
  for (const [k, v] of Object.entries(out)) {
    const m = typeof v === 'string' ? /^\+(\d+)d$/.exec(v) : null;
    if (!m) continue;
    const d = new Date();
    d.setDate(d.getDate() + Number(m[1]));
    out[k] = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  return out;
}
