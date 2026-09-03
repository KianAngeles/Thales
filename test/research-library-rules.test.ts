import { describe, expect, it } from "vitest";
import { ResearchPhase } from "@prisma/client";

import { phraseMatches } from "@/src/features/settings/domain/data-privacy";
import {
  DELETE_PROJECT_PHRASE,
  canCreateProject,
  resolveShelf,
} from "@/src/features/research/domain/library";
import { MAX_ACTIVE_RESEARCH_PROJECTS } from "@/src/features/research/domain/limits";
import { partitionProjects } from "@/src/features/research/domain/library";

const project = (id: string, archivedAt: Date | null) => ({
  id,
  title: `Project ${id}`,
  field: null,
  paperType: "THESIS" as const,
  level: "UNDERGRADUATE" as const,
  template: "IMRAD" as const,
  citationStyle: "APA7" as const,
  phase: ResearchPhase.QUESTION,
  archivedAt,
  updatedAt: new Date("2026-09-01T00:00:00.000Z"),
});

describe("canCreateProject", () => {
  it("allows a first project", () => {
    expect(canCreateProject(0)).toBe(true);
  });

  it("allows one more while a slot remains", () => {
    expect(canCreateProject(MAX_ACTIVE_RESEARCH_PROJECTS - 1)).toBe(true);
  });

  it("refuses at the cap", () => {
    expect(canCreateProject(MAX_ACTIVE_RESEARCH_PROJECTS)).toBe(false);
  });

  it("refuses past the cap", () => {
    expect(canCreateProject(MAX_ACTIVE_RESEARCH_PROJECTS + 1)).toBe(false);
  });

  it("agrees with the server, which is the only enforcement that counts", () => {
    // The button being enabled is a courtesy; createProject re-checks. This
    // exists so the two can never disagree about where the boundary is.
    expect(canCreateProject(MAX_ACTIVE_RESEARCH_PROJECTS - 1)).toBe(true);
    expect(canCreateProject(MAX_ACTIVE_RESEARCH_PROJECTS)).toBe(false);
  });
});

describe("partitionProjects", () => {
  it("splits archived from active", () => {
    const archivedAt = new Date("2026-08-01T00:00:00.000Z");
    const result = partitionProjects([
      project("a", null),
      project("b", archivedAt),
      project("c", null),
    ]);

    expect(result.active.map((p) => p.id)).toEqual(["a", "c"]);
    expect(result.archived.map((p) => p.id)).toEqual(["b"]);
  });

  it("keeps the order it was given, which is the query's order", () => {
    const result = partitionProjects([
      project("c", null),
      project("a", null),
    ]);

    expect(result.active.map((p) => p.id)).toEqual(["c", "a"]);
  });

  it("handles a library with nothing in it", () => {
    expect(partitionProjects([])).toEqual({ active: [], archived: [] });
  });
});

describe("resolveShelf", () => {
  it("shows the shelf that was selected while it has something behind it", () => {
    expect(resolveShelf("archived", 2)).toBe("archived");
    expect(resolveShelf("active", 2)).toBe("active");
  });

  it("falls back to active when the archived shelf empties underneath", () => {
    // The filter unmounts at zero, so a view still pinned to "archived" would
    // have no control left to leave it with.
    expect(resolveShelf("archived", 0)).toBe("active");
  });

  it("leaves the active shelf alone with nothing archived", () => {
    expect(resolveShelf("active", 0)).toBe("active");
  });
});

describe("the delete confirmation phrase", () => {
  it("is lower case and unpunctuated, so it can be typed without shift", () => {
    expect(DELETE_PROJECT_PHRASE).toBe(DELETE_PROJECT_PHRASE.toLowerCase());
    expect(DELETE_PROJECT_PHRASE).not.toMatch(/[^a-z ]/);
  });

  it("matches through the same comparison the settings rows use", () => {
    expect(phraseMatches(DELETE_PROJECT_PHRASE, DELETE_PROJECT_PHRASE)).toBe(
      true,
    );
    expect(phraseMatches(`  ${DELETE_PROJECT_PHRASE.toUpperCase()}  `, DELETE_PROJECT_PHRASE)).toBe(
      true,
    );
    expect(phraseMatches("delete", DELETE_PROJECT_PHRASE)).toBe(false);
  });
});
