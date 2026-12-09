import { describe, expect, it } from "vite-plus/test";

import {
  arrangeProjectsBySections,
  collectChildThreads,
  createSection,
  deleteSection,
  moveProjectToSection,
  moveSection,
  nestGroupFollowers,
  orderGroupFollowers,
  placeNewProjects,
  planNestedFolderRows,
  renameSection,
  resolveNestExpanded,
  seedSidebarSections,
  UNSORTED_SECTION_ID,
} from "./sidebarSections.logic";

const project = (projectKey: string, title = projectKey) => ({ projectKey, title });
const keysBySection = (state: ReturnType<typeof seedSidebarSections>) =>
  arrangeProjectsBySections(
    state,
    [...state.sections.flatMap((s) => s.projectKeys), ...state.unsorted.projectKeys].map((key) =>
      project(key),
    ),
  ).map((section) => [section.name ?? "Unsorted", section.projects.map((p) => p.projectKey)]);

describe("seedSidebarSections", () => {
  it("files Sherpa by exact title, Andronix by substring, and the rest as Unsorted", () => {
    const state = seedSidebarSections([
      project("a", "Sherpa"),
      project("b", "sherpa-web"),
      project("c", "Andronix App"),
      project("d", "my-andronix-site"),
      project("e", "Personal"),
    ]);
    expect(keysBySection(state)).toEqual([
      ["Sherpa", ["a"]],
      ["Andronix", ["c", "d"]],
      ["Unsorted", ["b", "e"]],
    ]);
  });
});

describe("placeNewProjects", () => {
  it("files late arrivals by title and keeps manual moves", () => {
    let state = seedSidebarSections([project("a", "Sherpa"), project("b", "Notes")]);
    state = moveProjectToSection(state, "a", UNSORTED_SECTION_ID);
    const next = placeNewProjects(state, [
      project("a", "Sherpa"),
      project("b", "Notes"),
      project("c", "Andronix"),
    ]);
    expect(keysBySection(next)).toEqual([
      ["Sherpa", []],
      ["Andronix", ["c"]],
      ["Unsorted", ["b", "a"]],
    ]);
    // Nothing new: same object, so nothing re-renders or re-saves.
    expect(placeNewProjects(next, [project("a"), project("c")])).toBe(next);
  });

  it("sends a seeded title to Unsorted once its section is deleted", () => {
    const state = deleteSection(seedSidebarSections([]), "seed-andronix");
    expect(keysBySection(placeNewProjects(state, [project("x", "Andronix")]))).toEqual([
      ["Sherpa", []],
      ["Unsorted", ["x"]],
    ]);
  });
});

describe("section edits", () => {
  it("moves a project between sections at an index", () => {
    let state = seedSidebarSections([
      project("s", "Sherpa"),
      project("a1", "andronix-1"),
      project("a2", "andronix-2"),
    ]);
    state = moveProjectToSection(state, "s", "seed-andronix", 1);
    expect(keysBySection(state)).toEqual([
      ["Sherpa", []],
      ["Andronix", ["a1", "s", "a2"]],
      ["Unsorted", []],
    ]);
    // Reorder within the section.
    state = moveProjectToSection(state, "a2", "seed-andronix", 0);
    expect(state.sections[1]!.projectKeys).toEqual(["a2", "a1", "s"]);
  });

  it("creates, renames, reorders and deletes sections; delete empties into Unsorted", () => {
    let state = seedSidebarSections([project("s", "Sherpa")]);
    state = createSection(state, { id: "p", name: "  Personal " });
    state = renameSection(state, "p", "Home");
    state = renameSection(state, "p", "   ");
    state = moveSection(state, "p", 0);
    expect(state.sections.map((s) => s.name)).toEqual(["Home", "Sherpa", "Andronix"]);
    state = deleteSection(state, "seed-sherpa");
    expect(keysBySection(state)).toEqual([
      ["Home", []],
      ["Andronix", []],
      ["Unsorted", ["s"]],
    ]);
  });

  it("lists projects no section knows yet at the end of Unsorted", () => {
    const state = seedSidebarSections([project("s", "Sherpa")]);
    const arranged = arrangeProjectsBySections(state, [project("new"), project("s")]);
    expect(arranged.at(-1)).toMatchObject({
      id: UNSORTED_SECTION_ID,
      projects: [{ projectKey: "new" }],
    });
  });
});

describe("thread nesting", () => {
  const thread = (id: string, group: string | null = null, archivedAt: string | null = null) => ({
    id,
    group,
    archivedAt,
  });

  it("nests later group members under the group's first listed thread", () => {
    const threads = [thread("a", "g"), thread("b"), thread("c", "g"), thread("d", "h")];
    const ordered = orderGroupFollowers(threads, (t) => t.group);
    expect(ordered.map((t) => t.id)).toEqual(["a", "c", "b", "d"]);
    expect(
      nestGroupFollowers(ordered, (t) => t.group).map((row) => [
        row.thread.id,
        row.followers.map((t) => t.id),
      ]),
    ).toEqual([
      ["a", ["c"]],
      ["b", []],
      ["d", []],
    ]);
  });

  it("collects subagents depth first under the top thread, without archived ones", () => {
    const parentOf: Record<string, string> = { s1: "p", s2: "p", s1a: "s1", old: "p" };
    const children = collectChildThreads(
      [thread("p"), thread("s1"), thread("s1a"), thread("s2"), thread("old", null, "2026-01-01")],
      { keyOf: (t) => t.id, parentKeyOf: (t) => parentOf[t.id] ?? null },
    );
    expect([...children.keys()]).toEqual(["p"]);
    expect(children.get("p")!.map((c) => [c.thread.id, c.depth])).toEqual([
      ["s1", 0],
      ["s1a", 1],
      ["s2", 0],
    ]);
  });

  it("plans a closed toggle by default and opens it while a nested thread runs", () => {
    const threads = [thread("a", "g"), thread("b", "g"), thread("c")];
    const plan = (running: ReadonlySet<string>, overrides = new Map<string, boolean>()) =>
      planNestedFolderRows(threads, {
        keyOf: (t) => t.id,
        groupIdOf: (t) => t.group,
        childrenOf: new Map([["a", [{ thread: thread("sub"), depth: 0 }]]]),
        isRunning: (t) => running.has(t.id),
        expandedOverrides: overrides,
      }).map((row) =>
        row.kind === "toggle"
          ? `toggle:${row.count}:${row.expanded}`
          : `${row.kind}:${row.thread.id}${"last" in row && row.last ? ":last" : ""}${
              row.kind === "thread" && row.nested?.last ? ":last" : ""
            }`,
      );
    expect(plan(new Set())).toEqual(["thread:a", "toggle:2:false", "thread:c"]);
    expect(plan(new Set(["sub"]))).toEqual([
      "thread:a",
      "toggle:2:true",
      "thread:b",
      "child:sub:last",
      "thread:c",
    ]);
    expect(plan(new Set(["sub"]), new Map([["a", false]]))).toEqual([
      "thread:a",
      "toggle:2:false",
      "thread:c",
    ]);
  });

  it("opens nested rows while one runs unless the user chose otherwise", () => {
    expect(resolveNestExpanded(undefined, false)).toBe(false);
    expect(resolveNestExpanded(undefined, true)).toBe(true);
    expect(resolveNestExpanded(false, true)).toBe(false);
  });
});
