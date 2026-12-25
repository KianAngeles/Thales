// An in-memory stand-in for the slice of Prisma the outline code uses, for
// behaviour tests of chapters and parts (research piece 2a).
//
// It keeps the rules the real database keeps and the code relies on:
// - @@unique([projectId, order]) and the primary key, checked per statement
//   (the index is not deferrable — research-section-sql.test.ts);
// - parentId must name an existing row, and a row with parts cannot be deleted
//   (onDelete: Restrict);
// - a note's sectionId is cleared when its section goes (SetNull), and source
//   links go with either end (Cascade);
// - $transaction([...]) runs its statements in order and rolls all of them back
//   when one fails.
//
// Statements are lazy, like Prisma's: nothing runs until awaited or batched.
// The SQL itself is covered by the *-sql.test.ts suites.
//
// $executeRaw understands one shape only, the set-based section write from
// server/renumber.ts (sectionColumnUpdate): values are [ids, values, projectId,
// userId, parentId?], and the column is "order" or "wordTarget". It applies the
// rows one at a time and checks the unique index after each, as Postgres checks
// a non-deferrable index row by row — so a renumber that skipped its parking
// statement fails here too.

export type FakeSection = {
  id: string;
  projectId: string;
  userId: string;
  parentId: string | null;
  slot: string;
  title: string;
  order: number;
  format: string | null;
  formatOptions: unknown;
  aiContentFormat: string | null;
  aiDiagram: unknown;
  brief: unknown;
  briefEditedAt: Date | null;
  generationCount: number;
  wordTarget: number | null;
  studentContent: string;
  aiContent: string;
  assistMode: string;
  aiContentMode: string | null;
  aiFirstUsedAt: Date | null;
  aiStrongestMode: string | null;
  aiPackSourceIds: string[];
  createdAt: Date;
  updatedAt: Date;
};

export type FakeProject = {
  id: string;
  userId: string;
  template: string;
  level: string;
  paperType: string;
  researchQuestion: string | null;
  field: string | null;
  subQuestions: unknown;
  hypotheses: unknown;
  [key: string]: unknown;
};

type Where = Record<string, unknown>;

class Lazy<T> implements PromiseLike<T> {
  constructor(readonly run: () => T) {}
  then<A = T, B = never>(ok?: ((value: T) => A | PromiseLike<A>) | null, fail?: ((reason: unknown) => B | PromiseLike<B>) | null) {
    return Promise.resolve().then(this.run).then(ok, fail);
  }
}

let counter = 0;

export function createSectionStore() {
  const state = {
    sections: [] as FakeSection[],
    projects: [] as FakeProject[],
    sources: [] as { id: string; projectId: string; userId: string }[],
    notes: [] as { id: string; projectId: string; userId: string; sectionId: string | null }[],
    links: [] as { sectionId: string; sourceId: string }[],
  };

  function matches(row: Record<string, unknown>, where: Where = {}): boolean {
    return Object.entries(where).every(([key, condition]) => {
      const value = row[key];
      if (condition !== null && typeof condition === "object" && !(condition instanceof Date)) {
        const c = condition as { not?: unknown; in?: unknown[]; notIn?: unknown[] };
        if ("not" in c && value === c.not) return false;
        if (c.in && !c.in.includes(value)) return false;
        if (c.notIn && c.notIn.includes(value)) return false;
        return true;
      }
      return value === condition;
    });
  }

  function project(row: FakeSection, select?: Record<string, unknown>) {
    if (!select) return { ...row };
    const out: Record<string, unknown> = {};
    for (const [key, wanted] of Object.entries(select)) {
      if (!wanted) continue;
      if (key === "sources") {
        out.sources = state.links.filter((link) => link.sectionId === row.id).map((link) => ({ id: link.sourceId }));
      } else if (key === "project") {
        const owner = state.projects.find((p) => p.id === row.projectId)!;
        const fields = (wanted as { select: Record<string, boolean> }).select;
        out.project = Object.fromEntries(Object.keys(fields).map((field) => [field, owner[field]]));
      } else {
        out[key] = (row as Record<string, unknown>)[key];
      }
    }
    return out;
  }

  function sorted(rows: FakeSection[], orderBy?: { order?: "asc" | "desc" }) {
    if (!orderBy?.order) return rows;
    const dir = orderBy.order === "asc" ? 1 : -1;
    return [...rows].sort((a, b) => (a.order - b.order) * dir);
  }

  function checkUnique() {
    const seen = new Set<string>();
    const ids = new Set<string>();
    for (const row of state.sections) {
      const key = row.projectId + ":" + row.order;
      if (seen.has(key)) throw Object.assign(new Error("Unique constraint failed on (projectId, order)"), { code: "P2002" });
      if (ids.has(row.id)) throw Object.assign(new Error("Unique constraint failed on id"), { code: "P2002" });
      seen.add(key);
      ids.add(row.id);
    }
    for (const row of state.sections) {
      if (row.parentId !== null && !ids.has(row.parentId)) {
        throw Object.assign(new Error("Foreign key constraint failed on parentId"), { code: "P2003" });
      }
    }
  }

  function build(data: Partial<FakeSection>): FakeSection {
    counter += 1;
    return {
      id: data.id ?? "auto" + counter,
      parentId: null,
      format: null,
      formatOptions: null,
      aiContentFormat: null,
      aiDiagram: null,
      brief: null,
      briefEditedAt: null,
      generationCount: 0,
      wordTarget: null,
      studentContent: "",
      aiContent: "",
      assistMode: "COACH",
      aiContentMode: null,
      aiFirstUsedAt: null,
      aiStrongestMode: null,
      aiPackSourceIds: [],
      createdAt: new Date(0),
      updatedAt: new Date(0),
      projectId: "",
      userId: "",
      slot: "",
      title: "",
      order: 0,
      ...data,
    } as FakeSection;
  }

  function apply(row: FakeSection, data: Record<string, unknown>) {
    for (const [key, value] of Object.entries(data)) {
      if (key === "sources") {
        const op = value as { connect?: { id: string }; disconnect?: { id: string } };
        if (op.connect && !state.links.some((l) => l.sectionId === row.id && l.sourceId === op.connect!.id)) {
          state.links.push({ sectionId: row.id, sourceId: op.connect.id });
        }
        if (op.disconnect) {
          state.links = state.links.filter((l) => !(l.sectionId === row.id && l.sourceId === op.disconnect!.id));
        }
      } else if (value && typeof value === "object" && "increment" in (value as object)) {
        (row as Record<string, unknown>)[key] = ((row as Record<string, unknown>)[key] as number) + (value as { increment: number }).increment;
      } else {
        (row as Record<string, unknown>)[key] = value;
      }
    }
  }

  function remove(ids: Set<string>) {
    if (state.sections.some((row) => row.parentId && ids.has(row.parentId) && !ids.has(row.id))) {
      throw Object.assign(new Error("Foreign key constraint failed: the chapter still has parts"), { code: "P2003" });
    }
    state.sections = state.sections.filter((row) => !ids.has(row.id));
    state.links = state.links.filter((link) => !ids.has(link.sectionId));
    for (const note of state.notes) if (note.sectionId && ids.has(note.sectionId)) note.sectionId = null;
  }

  type Args = { where?: Where; select?: Record<string, unknown>; orderBy?: { order?: "asc" | "desc" }; data?: unknown; skipDuplicates?: boolean };

  const researchSection = {
    findMany: (args: Args = {}) => new Lazy(() =>
      sorted(state.sections.filter((row) => matches(row, args.where)), args.orderBy).map((row) => project(row, args.select))),
    findFirst: (args: Args = {}) => new Lazy(() => {
      const row = sorted(state.sections.filter((r) => matches(r, args.where)), args.orderBy)[0];
      return row ? project(row, args.select) : null;
    }),
    count: (args: Args = {}) => new Lazy(() => state.sections.filter((row) => matches(row, args.where)).length),
    aggregate: (args: Args & { _max?: { order?: boolean } }) => new Lazy(() => {
      const rows = state.sections.filter((row) => matches(row, args.where));
      return { _max: { order: rows.length ? Math.max(...rows.map((r) => r.order)) : null } };
    }),
    create: (args: Args) => new Lazy(() => {
      const row = build(args.data as Partial<FakeSection>);
      state.sections.push(row);
      checkUnique();
      return project(row, args.select);
    }),
    createMany: (args: Args) => new Lazy(() => {
      let count = 0;
      for (const data of args.data as Partial<FakeSection>[]) {
        const row = build(data);
        const clash = state.sections.some((r) => r.id === row.id || (r.projectId === row.projectId && r.order === row.order));
        if (clash && args.skipDuplicates) continue;
        state.sections.push(row);
        checkUnique();
        count += 1;
      }
      return { count };
    }),
    createManyAndReturn: (args: Args) => new Lazy(() => {
      const created = (args.data as Partial<FakeSection>[]).map((data) => {
        const row = build(data);
        state.sections.push(row);
        checkUnique();
        return row;
      });
      return created.map((row) => project(row, args.select));
    }),
    update: (args: Args) => new Lazy(() => {
      const row = state.sections.find((r) => matches(r, args.where));
      if (!row) throw Object.assign(new Error("Record to update not found."), { code: "P2025" });
      apply(row, args.data as Record<string, unknown>);
      checkUnique();
      return project(row, args.select);
    }),
    updateMany: (args: Args) => new Lazy(() => {
      const rows = state.sections.filter((row) => matches(row, args.where));
      for (const row of rows) {
        apply(row, args.data as Record<string, unknown>);
        checkUnique();
      }
      return { count: rows.length };
    }),
    deleteMany: (args: Args) => new Lazy(() => {
      const ids = new Set(state.sections.filter((row) => matches(row, args.where)).map((row) => row.id));
      remove(ids);
      return { count: ids.size };
    }),
  };

  /** The set-based write from server/renumber.ts; see the header. */
  function executeRaw(query: { text: string; values: unknown[] }) {
    return new Lazy(() => {
      const column = query.text.includes('"wordTarget"') ? "wordTarget" : query.text.includes('"order"') ? "order" : null;
      if (!column || !query.text.includes("unnest(")) throw new Error("fake store: unsupported raw SQL: " + query.text);
      const [ids, values, projectId, userId, parentId] = query.values as [string[], (number | null)[], string, string, string | undefined];
      let count = 0;
      ids.forEach((id, index) => {
        const row = state.sections.find((r) =>
          r.id === id && r.projectId === projectId && r.userId === userId && (parentId === undefined || r.parentId === parentId));
        if (!row) return;
        (row as Record<string, unknown>)[column] = values[index];
        checkUnique();
        count += 1;
      });
      return count;
    });
  }

  const prisma = {
    $executeRaw: executeRaw,
    researchSection,
    researchProject: {
      findFirst: (args: Args = {}) => new Lazy(() => {
        const row = state.projects.find((p) => matches(p, args.where));
        if (!row) return null;
        return args.select ? Object.fromEntries(Object.keys(args.select).map((key) => [key, row[key]])) : { ...row };
      }),
    },
    researchSource: {
      findFirst: (args: Args = {}) => new Lazy(() => state.sources.find((s) => matches(s, args.where)) ?? null),
    },
    researchNote: {
      findFirst: (args: Args = {}) => new Lazy(() => state.notes.find((n) => matches(n, args.where)) ?? null),
      updateMany: (args: Args) => new Lazy(() => {
        const rows = state.notes.filter((n) => matches(n, args.where));
        for (const note of rows) Object.assign(note, args.data);
        return { count: rows.length };
      }),
    },
    $transaction: async (statements: Lazy<unknown>[]) => {
      const snapshot = structuredClone({ sections: state.sections, notes: state.notes, links: state.links });
      try {
        const results = [];
        for (const statement of statements) results.push(statement.run());
        return results;
      } catch (error) {
        state.sections = snapshot.sections;
        state.notes = snapshot.notes;
        state.links = snapshot.links;
        throw error;
      }
    },
  };

  return {
    prisma,
    state,
    addProject(project: Partial<FakeProject> & { id: string; userId: string }) {
      state.projects.push({
        template: "FIVE_CHAPTER", level: "UNDERGRADUATE", paperType: "THESIS", researchQuestion: "Does it work?",
        field: null, subQuestions: null, hypotheses: null, ...project,
      });
    },
    addSection(data: Partial<FakeSection> & { id: string; projectId: string; userId: string; order: number }) {
      state.sections.push(build({ slot: data.id, title: data.id, ...data }));
      checkUnique();
    },
    /** Rows in a project, in order, for assertions. */
    outline(projectId: string) {
      return sorted(state.sections.filter((row) => row.projectId === projectId), { order: "asc" });
    },
    reset() {
      state.sections = [];
      state.projects = [];
      state.sources = [];
      state.notes = [];
      state.links = [];
    },
  };
}
