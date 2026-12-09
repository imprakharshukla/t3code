import type { ContextMenuItem, ContextMenuSource } from "@t3tools/contracts";
import { ChevronDownIcon } from "lucide-react";
import { useGT } from "gt-react";
import * as Schema from "effect/Schema";
import {
  useState,
  type DragEvent,
  type LiHTMLAttributes,
  type MouseEvent as ReactMouseEvent,
} from "react";

import { cn, randomUUID } from "~/lib/utils";
import { contextMenuSourceOf } from "../../contextMenuSource";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { readLocalApi } from "../../localApi";
import { CollapsibleSectionHeader } from "../ui/collapsible-section-header";
import {
  arrangeProjectsBySections,
  createSection,
  deleteSection,
  moveProjectToSection,
  moveSection,
  placeNewProjects,
  renameSection,
  sectionIdOfProject,
  seedSidebarSections,
  setSectionCollapsed,
  SidebarSectionsStateSchema,
  UNSORTED_SECTION_ID,
  type SidebarSectionsState,
} from "./sidebarSections.logic";

const SECTIONS_STORAGE_KEY = "t3code:custom:sidebar-sections";
const StoredSectionsSchema = Schema.NullOr(SidebarSectionsStateSchema);

const PROJECT_DRAG_TYPE = "application/x-t3code-sidebar-project";
const SECTION_DRAG_TYPE = "application/x-t3code-sidebar-section";

// Native drags can't read their payload during dragover, so the dragged item sits here.
let dragged: { kind: "project"; key: string } | { kind: "section"; id: string } | null = null;

type DropTarget =
  | { readonly kind: "folder"; readonly key: string; readonly after: boolean }
  | {
      readonly kind: "section";
      readonly id: string;
      readonly after: boolean;
      /** A section dragged over a heading draws a line; a project lights the heading. */
      readonly carrying: "project" | "section";
    };

const sameTarget = (a: DropTarget | null, b: DropTarget | null) =>
  a === b ||
  (a !== null &&
    b !== null &&
    a.kind === b.kind &&
    a.after === b.after &&
    (a.kind === "folder"
      ? a.key === (b as typeof a).key
      : a.id === (b as typeof a).id && a.carrying === (b as typeof a).carrying));

const lowerHalf = (event: DragEvent<HTMLElement>) => {
  const rect = event.currentTarget.getBoundingClientRect();
  return event.clientY > rect.top + rect.height / 2;
};

const DROP_LINE =
  "before:pointer-events-none before:absolute before:inset-x-2 before:h-0.5 before:rounded-full before:bg-primary";

/**
 * Sections for the folder sidebar, kept in local storage. Projects with no place yet are filed
 * by title (seeding the defaults on first run) as soon as they load.
 */
export function useSidebarSections(
  projects: ReadonlyArray<{ readonly projectKey: string; readonly displayName: string }>,
) {
  const gt = useGT();
  const [stored, setStored] = useLocalStorage<SidebarSectionsState | null, unknown>(
    SECTIONS_STORAGE_KEY,
    null,
    StoredSectionsSchema as Schema.Codec<SidebarSectionsState | null, unknown>,
  );
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [dropTarget, setDropTargetState] = useState<DropTarget | null>(null);
  const setDropTarget = (next: DropTarget | null) =>
    setDropTargetState((current) => (sameTarget(current, next) ? current : next));

  const placeable = projects.map((project) => ({
    projectKey: project.projectKey,
    title: project.displayName,
  }));
  // Placing is a pure function of what is stored and which projects exist, so it runs on read;
  // the next edit saves it.
  const place = (current: SidebarSectionsState | null) =>
    current === null ? seedSidebarSections(placeable) : placeNewProjects(current, placeable);
  const state = place(stored);
  const update = (change: (current: SidebarSectionsState) => SidebarSectionsState) =>
    setStored((current) => change(place(current)));

  const startNewSection = (thenMoveProjectKey?: string) => {
    const id = randomUUID();
    update((current) => {
      const created = createSection(current, { id, name: gt`New section` });
      return thenMoveProjectKey === undefined
        ? created
        : moveProjectToSection(created, thenMoveProjectKey, id);
    });
    setRenamingId(id);
  };

  const showSectionMenu = (
    sectionId: string,
    position: { x: number; y: number },
    source: ContextMenuSource,
  ) => {
    const api = readLocalApi();
    if (!api) return;
    const index = state.sections.findIndex((section) => section.id === sectionId);
    const userSection = index >= 0;
    const items: ContextMenuItem[] = [
      ...(userSection
        ? [
            { id: "rename", label: gt`Rename section` },
            { id: "up", label: gt`Move up`, disabled: index === 0 },
            { id: "down", label: gt`Move down`, disabled: index === state.sections.length - 1 },
          ]
        : []),
      { id: "new", label: gt`New section`, separatorBefore: userSection },
      ...(userSection
        ? [{ id: "delete", label: gt`Delete section`, destructive: true, separatorBefore: true }]
        : []),
    ];
    void api.contextMenu.show(items, position, source).then(
      (clicked) => {
        switch (clicked) {
          case "rename":
            setRenamingId(sectionId);
            return;
          case "up":
            update((current) => moveSection(current, sectionId, index - 1));
            return;
          case "down":
            update((current) => moveSection(current, sectionId, index + 1));
            return;
          case "new":
            startNewSection();
            return;
          case "delete":
            update((current) => deleteSection(current, sectionId));
            return;
        }
      },
      () => undefined,
    );
  };

  return {
    state,
    arrange: <T extends { readonly projectKey: string }>(groups: readonly T[]) =>
      arrangeProjectsBySections(state, groups),
    /** The groups whose folders show, in section order: collapsed sections hide theirs. */
    visibleInOrder: <T extends { readonly projectKey: string }>(groups: readonly T[]) =>
      arrangeProjectsBySections(state, groups).flatMap((section) =>
        section.collapsed ? [] : section.projects,
      ),
    renamingId,
    dropTarget,
    toggleSection: (sectionId: string, collapsed: boolean) =>
      update((current) => setSectionCollapsed(current, sectionId, !collapsed)),
    commitRename: (sectionId: string, name: string) => {
      update((current) => renameSection(current, sectionId, name));
      setRenamingId(null);
    },
    startRename: (sectionId: string) => setRenamingId(sectionId),
    cancelRename: () => setRenamingId(null),
    showSectionMenu,
    /** "Move to section" items for a project's context menu; ids start with `section:`. */
    moveToSectionMenuItem: (projectKey: string): ContextMenuItem => {
      const current = sectionIdOfProject(state, projectKey);
      return {
        id: "section:menu",
        label: gt`Move to section`,
        children: [
          ...state.sections.map((section) => ({
            id: `section:${section.id}`,
            label: section.name,
            checked: current === section.id,
          })),
          {
            id: `section:${UNSORTED_SECTION_ID}`,
            label: gt`Unsorted`,
            checked: current === UNSORTED_SECTION_ID,
          },
          { id: "section:new", label: gt`New section…`, separatorBefore: true },
        ],
      };
    },
    /** Handles a clicked `section:` item; false for any other id. */
    handleMoveToSectionChoice: (projectKey: string, choice: string): boolean => {
      if (!choice.startsWith("section:")) return false;
      const sectionId = choice.slice("section:".length);
      if (sectionId === "new") startNewSection(projectKey);
      else if (sectionId !== "menu")
        update((current) => moveProjectToSection(current, projectKey, sectionId));
      return true;
    },
    /** Drag props for a project folder's row at `index` in `sectionId`. */
    folderDragProps: (
      projectKey: string,
      sectionId: string,
      index: number,
    ): LiHTMLAttributes<HTMLLIElement> => {
      const target =
        dropTarget?.kind === "folder" && dropTarget.key === projectKey ? dropTarget : null;
      return {
        draggable: renamingId === null,
        className: cn(
          target && DROP_LINE,
          target && (target.after ? "before:-bottom-px" : "before:-top-px"),
        ),
        onDragStart: (event) => {
          dragged = { kind: "project", key: projectKey };
          event.dataTransfer.effectAllowed = "move";
          event.dataTransfer.setData(PROJECT_DRAG_TYPE, projectKey);
        },
        onDragEnd: () => {
          dragged = null;
          setDropTarget(null);
        },
        onDragOver: (event) => {
          if (dragged?.kind !== "project" || dragged.key === projectKey) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = "move";
          setDropTarget({ kind: "folder", key: projectKey, after: lowerHalf(event) });
        },
        onDragLeave: (event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null))
            setDropTarget(null);
        },
        onDrop: (event) => {
          const source = dragged;
          if (source?.kind !== "project" || source.key === projectKey) return;
          event.preventDefault();
          const after = lowerHalf(event);
          update((current) => {
            const keys =
              sectionId === UNSORTED_SECTION_ID
                ? current.unsorted.projectKeys
                : (current.sections.find((section) => section.id === sectionId)?.projectKeys ?? []);
            const withoutSource = keys.filter((key) => key !== source.key);
            const at = withoutSource.indexOf(projectKey);
            return moveProjectToSection(
              current,
              source.key,
              sectionId,
              at < 0 ? index : at + (after ? 1 : 0),
            );
          });
          dragged = null;
          setDropTarget(null);
        },
      };
    },
    /** Drag props for a section heading: projects drop into it, sections reorder around it. */
    headingDragProps: (sectionId: string) => {
      const userIndex = state.sections.findIndex((section) => section.id === sectionId);
      return {
        draggable: userIndex >= 0 && renamingId === null,
        onDragStart: (event: DragEvent<HTMLElement>) => {
          dragged = { kind: "section", id: sectionId };
          event.dataTransfer.effectAllowed = "move";
          event.dataTransfer.setData(SECTION_DRAG_TYPE, sectionId);
        },
        onDragEnd: () => {
          dragged = null;
          setDropTarget(null);
        },
        onDragOver: (event: DragEvent<HTMLElement>) => {
          if (dragged === null) return;
          if (dragged.kind === "section" && (userIndex < 0 || dragged.id === sectionId)) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = "move";
          setDropTarget({
            kind: "section",
            id: sectionId,
            after: dragged.kind === "section" && lowerHalf(event),
            carrying: dragged.kind,
          });
        },
        onDragLeave: (event: DragEvent<HTMLElement>) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null))
            setDropTarget(null);
        },
        onDrop: (event: DragEvent<HTMLElement>) => {
          const source = dragged;
          if (source === null) return;
          event.preventDefault();
          if (source.kind === "project") {
            // Dropped on a heading: first in that section, and open it so the folder shows.
            update((current) =>
              setSectionCollapsed(
                moveProjectToSection(current, source.key, sectionId, 0),
                sectionId,
                false,
              ),
            );
          } else if (source.id !== sectionId && userIndex >= 0) {
            const after = lowerHalf(event);
            update((current) => {
              const others = current.sections.filter((section) => section.id !== source.id);
              const at = others.findIndex((section) => section.id === sectionId);
              return moveSection(current, source.id, at + (after ? 1 : 0));
            });
          }
          dragged = null;
          setDropTarget(null);
        },
      };
    },
  };
}

export type SidebarSectionsController = ReturnType<typeof useSidebarSections>;

/** A user section's heading, drawn like the Working, Snoozed and Settled shelf headers. */
export function SidebarUserSectionHeading(props: {
  sections: SidebarSectionsController;
  sectionId: string;
  label: string;
  count: number;
  collapsed: boolean;
}) {
  const gt = useGT();
  const { sections, sectionId, collapsed } = props;
  const renaming = sections.renamingId === sectionId;
  const target =
    sections.dropTarget?.kind === "section" && sections.dropTarget.id === sectionId
      ? sections.dropTarget
      : null;
  const drag = sections.headingDragProps(sectionId);
  const openMenu = (event: ReactMouseEvent) => {
    event.preventDefault();
    sections.showSectionMenu(
      sectionId,
      { x: event.clientX, y: event.clientY },
      contextMenuSourceOf(event),
    );
  };
  return (
    <li
      data-testid="sidebar-user-section"
      className={cn(
        "relative mx-0.5 mt-3 h-8 list-none first:mt-0",
        target?.carrying === "section" && DROP_LINE,
        target?.carrying === "section" && (target.after ? "before:-bottom-px" : "before:-top-px"),
      )}
      onDragOver={drag.onDragOver}
      onDragLeave={drag.onDragLeave}
      onDrop={drag.onDrop}
    >
      {renaming ? (
        <input
          autoFocus
          aria-label={gt`Section name`}
          defaultValue={props.label}
          onFocus={(event) => event.currentTarget.select()}
          onBlur={(event) => sections.commitRename(sectionId, event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") sections.commitRename(sectionId, event.currentTarget.value);
            else if (event.key === "Escape") sections.cancelRename();
          }}
          className="h-8 w-full rounded-md bg-transparent px-2 text-xs font-medium text-sidebar-foreground outline-none ring-2 ring-inset ring-ring/70"
        />
      ) : (
        <CollapsibleSectionHeader
          data-sidebar-row={`user-section:${sectionId}`}
          expanded={!collapsed}
          tone={target?.carrying === "project" ? "accent" : "muted"}
          onClick={() => sections.toggleSection(sectionId, collapsed)}
          onDoubleClick={() => {
            if (sectionId !== UNSORTED_SECTION_ID) sections.startRename(sectionId);
          }}
          onContextMenu={openMenu}
          draggable={drag.draggable}
          onDragStart={drag.onDragStart}
          onDragEnd={drag.onDragEnd}
          accessory={
            collapsed ? <span className="font-normal tabular-nums">{props.count}</span> : undefined
          }
        >
          {props.label}
        </CollapsibleSectionHeader>
      )}
    </li>
  );
}

/** The row under a thread that opens or closes the threads nested under it. */
export function SidebarNestToggle(props: {
  parentRowId: string;
  count: number;
  running: boolean;
  expanded: boolean;
  onToggle: () => void;
}) {
  const gt = useGT();
  return (
    <li className="list-none">
      <button
        type="button"
        data-sidebar-row={`${props.parentRowId}:nested`}
        data-sidebar-parent={props.parentRowId}
        aria-expanded={props.expanded}
        onClick={props.onToggle}
        className="flex h-6 w-full cursor-pointer items-center gap-1.5 rounded-md ps-9 pe-2.5 text-left text-xs text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground"
      >
        <ChevronDownIcon
          aria-hidden
          className={cn("size-3 shrink-0 transition-transform", !props.expanded && "-rotate-90")}
        />
        <span className="min-w-0 truncate">{gt`${{ count: props.count }} nested`}</span>
        {props.running ? <span className="size-1.5 shrink-0 rounded-full bg-info" /> : null}
      </button>
    </li>
  );
}

/** A subagent or delegated task under its parent thread. It opens the thread; nothing else. */
export function SidebarChildThreadRow(props: {
  rowId: string;
  parentRowId: string;
  title: string;
  depth: number;
  running: boolean;
  active: boolean;
  last: boolean;
  onOpen: () => void;
}) {
  return (
    <li
      className="relative list-none"
      style={{ paddingInlineStart: `${1.25 + props.depth * 0.75}rem` }}
    >
      <span
        aria-hidden
        className="pointer-events-none absolute start-3 -top-px bottom-0 w-2 text-sidebar-foreground opacity-20"
      >
        {props.last ? null : <span className="absolute inset-y-0 start-0 w-px bg-current" />}
        <span className="absolute start-0 top-0 h-[calc(--spacing(3.5)+1px)] w-full rounded-es border-s border-b border-current" />
      </span>
      <button
        type="button"
        data-sidebar-row={props.rowId}
        data-sidebar-parent={props.parentRowId}
        aria-current={props.active ? "page" : undefined}
        onClick={props.onOpen}
        className={cn(
          "flex h-7 w-full cursor-pointer items-center gap-2 rounded-md ps-3 pe-2.5 text-left text-sm hover:bg-sidebar-row-hover",
          props.active
            ? "bg-sidebar-row-hover text-sidebar-foreground"
            : "text-sidebar-muted-foreground hover:text-sidebar-foreground",
        )}
      >
        <span className="min-w-0 flex-1 truncate">{props.title}</span>
        {props.running ? <span className="size-1.5 shrink-0 rounded-full bg-info" /> : null}
      </button>
    </li>
  );
}
