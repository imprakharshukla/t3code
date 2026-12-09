import * as Schema from "effect/Schema";

/**
 * User-defined sidebar sections: named headings that hold project folders. They live only in
 * this client's local storage; the server never sees them.
 */

export const UNSORTED_SECTION_ID = "unsorted";

export const SidebarSectionSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  collapsed: Schema.Boolean,
  projectKeys: Schema.Array(Schema.String),
});
export type SidebarUserSection = typeof SidebarSectionSchema.Type;

export const SidebarSectionsStateSchema = Schema.Struct({
  sections: Schema.Array(SidebarSectionSchema),
  /** Unsorted keeps its own list, so a project moved there by hand stays there. */
  unsorted: Schema.Struct({
    collapsed: Schema.Boolean,
    projectKeys: Schema.Array(Schema.String),
  }),
});
export type SidebarSectionsState = typeof SidebarSectionsStateSchema.Type;

export interface SidebarSectionProject {
  readonly projectKey: string;
  readonly title: string;
}

const SEED_SECTION_NAMES = ["Sherpa", "Andronix"] as const;

/** The section a project starts in: "Sherpa" by exact title, "Andronix" by substring. */
function seedSectionNameForTitle(title: string): string | null {
  const normalized = title.trim().toLowerCase();
  const [sherpa, andronix] = SEED_SECTION_NAMES;
  if (normalized === sherpa.toLowerCase()) return sherpa;
  if (normalized.includes(andronix.toLowerCase())) return andronix;
  return null;
}

function findSectionByName(state: SidebarSectionsState, name: string) {
  const wanted = name.trim().toLowerCase();
  return state.sections.find((section) => section.name.trim().toLowerCase() === wanted);
}

function placedKeys(state: SidebarSectionsState): Set<string> {
  const keys = new Set(state.unsorted.projectKeys);
  for (const section of state.sections) for (const key of section.projectKeys) keys.add(key);
  return keys;
}

/**
 * Files every project no list holds yet: into the section its title seeds when that section
 * exists, else Unsorted. Returns the same state when nothing is new.
 */
export function placeNewProjects(
  state: SidebarSectionsState,
  projects: readonly SidebarSectionProject[],
): SidebarSectionsState {
  const placed = placedKeys(state);
  const fresh = projects.filter((project) => !placed.has(project.projectKey));
  if (fresh.length === 0) return state;
  const additions = new Map<string, string[]>();
  const unsorted: string[] = [];
  for (const project of fresh) {
    if (placed.has(project.projectKey)) continue;
    placed.add(project.projectKey);
    const seedName = seedSectionNameForTitle(project.title);
    const section = seedName === null ? undefined : findSectionByName(state, seedName);
    if (section) {
      const list = additions.get(section.id) ?? [];
      list.push(project.projectKey);
      additions.set(section.id, list);
    } else {
      unsorted.push(project.projectKey);
    }
  }
  return {
    sections: state.sections.map((section) => {
      const added = additions.get(section.id);
      return added ? { ...section, projectKeys: [...section.projectKeys, ...added] } : section;
    }),
    unsorted: unsorted.length
      ? { ...state.unsorted, projectKeys: [...state.unsorted.projectKeys, ...unsorted] }
      : state.unsorted,
  };
}

/** First run: the seed sections, with every known project filed by title. */
export function seedSidebarSections(
  projects: readonly SidebarSectionProject[],
): SidebarSectionsState {
  return placeNewProjects(
    {
      sections: SEED_SECTION_NAMES.map((name) => ({
        id: `seed-${name.toLowerCase()}`,
        name,
        collapsed: false,
        projectKeys: [],
      })),
      unsorted: { collapsed: false, projectKeys: [] },
    },
    projects,
  );
}

/** Moves a project to `index` in a section (Unsorted by its id); the end when no index. */
export function moveProjectToSection(
  state: SidebarSectionsState,
  projectKey: string,
  sectionId: string,
  index?: number,
): SidebarSectionsState {
  const target =
    sectionId === UNSORTED_SECTION_ID
      ? state.unsorted
      : state.sections.find((section) => section.id === sectionId);
  if (!target) return state;
  const insert = (keys: readonly string[]) => {
    const without = keys.filter((key) => key !== projectKey);
    const at = Math.max(0, Math.min(index ?? without.length, without.length));
    return [...without.slice(0, at), projectKey, ...without.slice(at)];
  };
  const remove = (keys: readonly string[]) =>
    keys.includes(projectKey) ? keys.filter((key) => key !== projectKey) : keys;
  return {
    sections: state.sections.map((section) =>
      section.id === sectionId
        ? { ...section, projectKeys: insert(section.projectKeys) }
        : { ...section, projectKeys: remove(section.projectKeys) },
    ),
    unsorted: {
      ...state.unsorted,
      projectKeys:
        sectionId === UNSORTED_SECTION_ID
          ? insert(state.unsorted.projectKeys)
          : remove(state.unsorted.projectKeys),
    },
  };
}

export function createSection(
  state: SidebarSectionsState,
  input: { readonly id: string; readonly name: string },
): SidebarSectionsState {
  const name = input.name.trim();
  if (name.length === 0 || state.sections.some((section) => section.id === input.id)) return state;
  return {
    ...state,
    sections: [...state.sections, { id: input.id, name, collapsed: false, projectKeys: [] }],
  };
}

export function renameSection(
  state: SidebarSectionsState,
  sectionId: string,
  name: string,
): SidebarSectionsState {
  const trimmed = name.trim();
  if (trimmed.length === 0) return state;
  return {
    ...state,
    sections: state.sections.map((section) =>
      section.id === sectionId ? { ...section, name: trimmed } : section,
    ),
  };
}

/** Deletes a section; its projects go to the end of Unsorted. */
export function deleteSection(
  state: SidebarSectionsState,
  sectionId: string,
): SidebarSectionsState {
  const doomed = state.sections.find((section) => section.id === sectionId);
  if (!doomed) return state;
  return {
    sections: state.sections.filter((section) => section.id !== sectionId),
    unsorted: {
      ...state.unsorted,
      projectKeys: [...state.unsorted.projectKeys, ...doomed.projectKeys],
    },
  };
}

/** Moves a section to `index` among the user's sections. Unsorted always stays last. */
export function moveSection(
  state: SidebarSectionsState,
  sectionId: string,
  index: number,
): SidebarSectionsState {
  const from = state.sections.findIndex((section) => section.id === sectionId);
  if (from < 0) return state;
  const without = state.sections.filter((section) => section.id !== sectionId);
  const at = Math.max(0, Math.min(index, without.length));
  if (at === from) return state;
  return {
    ...state,
    sections: [...without.slice(0, at), state.sections[from]!, ...without.slice(at)],
  };
}

export function setSectionCollapsed(
  state: SidebarSectionsState,
  sectionId: string,
  collapsed: boolean,
): SidebarSectionsState {
  if (sectionId === UNSORTED_SECTION_ID)
    return { ...state, unsorted: { ...state.unsorted, collapsed } };
  return {
    ...state,
    sections: state.sections.map((section) =>
      section.id === sectionId ? { ...section, collapsed } : section,
    ),
  };
}

export interface ArrangedSidebarSection<TProject> {
  readonly id: string;
  readonly name: string | null;
  readonly collapsed: boolean;
  readonly projects: TProject[];
}

/**
 * The folders under each heading, in section order, with Unsorted last. A project no list holds
 * yet (it arrived since the last save) shows at the end of Unsorted.
 */
export function arrangeProjectsBySections<TProject extends { readonly projectKey: string }>(
  state: SidebarSectionsState,
  projects: readonly TProject[],
): ArrangedSidebarSection<TProject>[] {
  const byKey = new Map(projects.map((project) => [project.projectKey, project] as const));
  const used = new Set<string>();
  const take = (keys: readonly string[]) =>
    keys.flatMap((key) => {
      const project = byKey.get(key);
      if (!project || used.has(key)) return [];
      used.add(key);
      return [project];
    });
  const sections: ArrangedSidebarSection<TProject>[] = state.sections.map((section) => ({
    id: section.id,
    name: section.name,
    collapsed: section.collapsed,
    projects: take(section.projectKeys),
  }));
  const unsorted = take(state.unsorted.projectKeys);
  for (const project of projects) if (!used.has(project.projectKey)) unsorted.push(project);
  sections.push({
    id: UNSORTED_SECTION_ID,
    name: null,
    collapsed: state.unsorted.collapsed,
    projects: unsorted,
  });
  return sections;
}

/** The section that holds a project, Unsorted when none does. */
export function sectionIdOfProject(state: SidebarSectionsState, projectKey: string): string {
  return (
    state.sections.find((section) => section.projectKeys.includes(projectKey))?.id ??
    UNSORTED_SECTION_ID
  );
}

// ── Nesting ──────────────────────────────────────────────────────────────────────────────────

/**
 * Moves each thread group's later members to just after its first, keeping everything else in
 * order, so a preview cut never splits a group from the thread it nests under.
 */
export function orderGroupFollowers<T>(
  threads: readonly T[],
  groupIdOf: (thread: T) => string | null,
): T[] {
  const followers = new Map<string, T[]>();
  const leaders = new Set<T>();
  for (const thread of threads) {
    const group = groupIdOf(thread);
    if (group === null) continue;
    const list = followers.get(group);
    if (list) list.push(thread);
    else {
      followers.set(group, []);
      leaders.add(thread);
    }
  }
  if ([...followers.values()].every((list) => list.length === 0)) return [...threads];
  const ordered: T[] = [];
  for (const thread of threads) {
    const group = groupIdOf(thread);
    if (group !== null && !leaders.has(thread)) continue;
    ordered.push(thread);
    if (group !== null) ordered.push(...followers.get(group)!);
  }
  return ordered;
}

/** Each listed thread with the later members of its thread group nested under it. */
export function nestGroupFollowers<T>(
  threads: readonly T[],
  groupIdOf: (thread: T) => string | null,
): Array<{ readonly thread: T; readonly followers: T[] }> {
  const rows: Array<{ thread: T; followers: T[] }> = [];
  const leaderOf = new Map<string, { thread: T; followers: T[] }>();
  for (const thread of threads) {
    const group = groupIdOf(thread);
    const leader = group === null ? undefined : leaderOf.get(group);
    if (leader) {
      leader.followers.push(thread);
      continue;
    }
    const row = { thread, followers: [] as T[] };
    rows.push(row);
    if (group !== null) leaderOf.set(group, row);
  }
  return rows;
}

export interface NestedChildThread<T> {
  readonly thread: T;
  /** 0 for a direct child, 1 for its child, and so on. */
  readonly depth: number;
}

/**
 * Every thread's descendants (subagents, and tasks a linked environment runs for it), depth
 * first, keyed by the parent's key. Archived threads are left out.
 */
export function collectChildThreads<T extends { readonly archivedAt: string | null }>(
  threads: readonly T[],
  input: {
    readonly keyOf: (thread: T) => string;
    /** The parent's key when the thread nests under one, else null. */
    readonly parentKeyOf: (thread: T) => string | null;
  },
): ReadonlyMap<string, ReadonlyArray<NestedChildThread<T>>> {
  const direct = new Map<string, T[]>();
  for (const thread of threads) {
    if (thread.archivedAt !== null) continue;
    const parent = input.parentKeyOf(thread);
    if (parent === null) continue;
    const list = direct.get(parent);
    if (list) list.push(thread);
    else direct.set(parent, [thread]);
  }
  const result = new Map<string, NestedChildThread<T>[]>();
  if (direct.size === 0) return result;
  const isChild = new Set<string>();
  for (const list of direct.values()) for (const child of list) isChild.add(input.keyOf(child));
  for (const parentKey of direct.keys()) {
    const flat: NestedChildThread<T>[] = [];
    const seen = new Set<string>([parentKey]);
    const walk = (key: string, depth: number) => {
      for (const child of direct.get(key) ?? []) {
        const childKey = input.keyOf(child);
        if (seen.has(childKey)) continue;
        seen.add(childKey);
        flat.push({ thread: child, depth });
        walk(childKey, depth + 1);
      }
    };
    walk(parentKey, 0);
    result.set(parentKey, flat);
  }
  // A child's own descendants already show under the top thread, so only roots keep a list.
  for (const key of isChild) result.delete(key);
  return result;
}

/** Nested rows start closed and open on their own while any of them is running. */
export function resolveNestExpanded(
  override: boolean | undefined,
  anyChildRunning: boolean,
): boolean {
  return override ?? anyChildRunning;
}

export type NestedFolderRow<T> =
  | {
      readonly kind: "thread";
      readonly thread: T;
      /** Set for a later member of a thread group, drawn under the group's first thread. */
      readonly nested?: { readonly parentRowId: string; readonly last: boolean };
    }
  | {
      readonly kind: "toggle";
      readonly parentKey: string;
      readonly count: number;
      readonly running: boolean;
      readonly expanded: boolean;
    }
  | {
      readonly kind: "child";
      readonly thread: T;
      readonly depth: number;
      readonly parentRowId: string;
      readonly last: boolean;
    };

/**
 * A folder's rows: each thread, then (when it has any) a toggle and the threads nested under it:
 * its group's later members and every subagent or delegated task below either.
 */
export function planNestedFolderRows<T>(
  threads: readonly T[],
  input: {
    readonly keyOf: (thread: T) => string;
    readonly groupIdOf: (thread: T) => string | null;
    readonly childrenOf: ReadonlyMap<string, ReadonlyArray<NestedChildThread<T>>>;
    readonly isRunning: (thread: T) => boolean;
    readonly expandedOverrides: ReadonlyMap<string, boolean>;
  },
): NestedFolderRow<T>[] {
  const rows: NestedFolderRow<T>[] = [];
  const pushChildren = (parentKey: string, endsNest: boolean) => {
    const children = input.childrenOf.get(parentKey) ?? [];
    for (const [index, child] of children.entries()) {
      rows.push({
        kind: "child",
        thread: child.thread,
        depth: child.depth,
        parentRowId: parentKey,
        last: endsNest && index === children.length - 1,
      });
    }
  };
  for (const { thread, followers } of nestGroupFollowers(threads, input.groupIdOf)) {
    rows.push({ kind: "thread", thread });
    const parentKey = input.keyOf(thread);
    const nested = [
      ...followers.flatMap((follower) => [
        follower,
        ...(input.childrenOf.get(input.keyOf(follower)) ?? []).map((child) => child.thread),
      ]),
      ...(input.childrenOf.get(parentKey) ?? []).map((child) => child.thread),
    ];
    if (nested.length === 0) continue;
    const running = nested.some(input.isRunning);
    const expanded = resolveNestExpanded(input.expandedOverrides.get(parentKey), running);
    rows.push({ kind: "toggle", parentKey, count: nested.length, running, expanded });
    if (!expanded) continue;
    const ownChildren = input.childrenOf.has(parentKey);
    for (const [index, follower] of followers.entries()) {
      const followerKey = input.keyOf(follower);
      const lastFollower = index === followers.length - 1 && !ownChildren;
      rows.push({
        kind: "thread",
        thread: follower,
        nested: {
          parentRowId: parentKey,
          last: lastFollower && !input.childrenOf.has(followerKey),
        },
      });
      pushChildren(followerKey, lastFollower);
    }
    pushChildren(parentKey, true);
  }
  return rows;
}
