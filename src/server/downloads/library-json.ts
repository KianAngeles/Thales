import "server-only";

import { Prisma } from "@prisma/client";
import { prisma } from "@/src/lib/db/client";

// Writes a student's records as JSON, a little at a time, in the exact form of
// `JSON.stringify(everything, null, 2)`.
//
// Each list is read in two steps. First an index: the ids in their order, with
// the size of each record. Then the records themselves, about 1 MB in one query,
// so forty long documents and forty thousand short messages both take few round
// trips and never fill the memory. A single record is always read whole.

type Row = { id: string };

type Order = {
  /** The table of the records, as the database names it. */
  table: Prisma.ModelName;
  /** Newest first. Otherwise oldest first. */
  newestFirst?: true;
  /** Comes before the id for records of the same moment. */
  then?: "position";
};

/** Records that are written inside the record they belong to. */
type Nested = Order & {
  key: string;
  /** The column that names the record they belong to. */
  parent: string;
  /** Asks for the owner of the record it belongs to, since it has none of its own. */
  read: (id: { in: string[] }, userId: string) => Promise<Row[]>;
};

export type JsonList = Order & {
  key: string;
  /**
   * For an order the student can change: the whole index is read at once, since
   * going on from the last record could meet one twice.
   */
  orderBy?: Prisma.Sql;
  /** Gets the owner with the ids, so a record can only be the student's own. */
  read: (where: { userId: string; id: { in: string[] } }) => Promise<Row[]>;
  /** What is written of a record, when that isn't all of it. */
  write?: (row: never) => object;
  nested?: Nested[];
};

/** Ids and sizes read at once: about 200 KB. */
const INDEX_ROWS = 2_000;
/** How much of the library one query reads, unless a single record is larger. */
const PAGE_BYTES = 1_000_000;
/** Most records in one query, however small. */
const PAGE_ROWS = 1_000;

type IndexRow = {
  id: string;
  bytes: number;
  at: string;
  then: number;
  /** The record it is written in, and when that was made. */
  parentId: string | null;
  parentAt: string | null;
};

const name = (value: string) => Prisma.raw(`"${value}"`);
// As text, in one width: it is compared here and handed back as it came, so no
// time zone gets between.
const moment = (column: Prisma.Sql) => Prisma.sql`to_char(${column}, 'YYYY-MM-DD HH24:MI:SS.MS')`;

/** Where a page of the index ended. `whole`: with the last id inside its parent. */
type Last = IndexRow & { whole?: boolean };

/**
 * The next ids after `last`, in order. Everything there is counts at first;
 * further on, only what existed when the download began. Except inside a parent
 * whose ids were not listed yet: those count as they are now, since a deck made
 * again has only new cards. With `parent`, only the ids inside that one record.
 */
function readIndex(list: JsonList, nested: Nested | undefined, userId: string, began: Date, last?: Last, parent?: string) {
  const { table, newestFirst, then } = nested ?? list;
  const thenBy = then ? Prisma.sql`t.${name(then)}` : Prisma.sql`0::int`;
  const id = Prisma.sql`t.id COLLATE "C"`;
  const parentId = Prisma.sql`p.id COLLATE "C"`;

  const from = nested
    ? Prisma.sql`${name(table)} t JOIN ${name(list.table)} p ON p.id = t.${name(nested.parent)} WHERE p."userId" = ${userId} ${parent === undefined ? Prisma.empty : Prisma.sql`AND p.id = ${parent}`}`
    : Prisma.sql`${name(table)} t WHERE t."userId" = ${userId}`;
  const own = Prisma.sql`t."createdAt", ${thenBy}, ${id}`;
  const parents = Prisma.sql`p."createdAt", ${parentId}`;
  const keys = nested ? Prisma.sql`${parents}, ${own}` : own;
  // Further in the same list, or in the same parent.
  const further = last && Prisma.sql`(${own}) ${newestFirst ? Prisma.sql`<` : Prisma.sql`>`} (${last.at}::text::timestamp, ${last.then}::int, ${last.id})
        AND t."createdAt" <= ${began.toISOString().slice(0, -1)}::text::timestamp`;
  const nextParents = last && nested && Prisma.sql`(${parents}) > (${last.parentAt}::text::timestamp, ${last.parentId})`;
  const after = !last ? Prisma.empty
    : !nextParents ? Prisma.sql`AND ${further}`
    : last.whole ? Prisma.sql`AND ${nextParents}`
    : Prisma.sql`AND (${nextParents} OR (p.id = ${last.parentId} AND ${further}))`;
  const order = !nested && list.orderBy
    ? list.orderBy
    : newestFirst ? Prisma.sql`t."createdAt" DESC, ${id} DESC` : keys;

  // Measured in an outer query, so only for the rows of this page.
  return prisma.$queryRaw<IndexRow[]>`
    SELECT page.*, (SELECT octet_length(whole::text) FROM ${name(table)} whole WHERE whole.id = page.id) AS bytes
    FROM (
      SELECT row_number() OVER (ORDER BY ${order})::int AS place, t.id, ${moment(Prisma.sql`t."createdAt"`)} AS at, ${thenBy}::int AS "then",
        ${nested ? Prisma.sql`p.id` : Prisma.sql`NULL`} AS "parentId", ${nested ? moment(Prisma.sql`p."createdAt"`) : Prisma.sql`NULL`} AS "parentAt"
      FROM ${from} ${after}
      ORDER BY ${order}
      ${!nested && list.orderBy ? Prisma.empty : Prisma.sql`LIMIT ${INDEX_ROWS}`}
    ) page
    ORDER BY page.place`;
}

/** Without its row when it was deleted since the index was read. */
type Found = { index: IndexRow; row?: Row };

/**
 * Where the parent of the id at `at` begins, `start` at the earliest. No page
 * ends inside a parent that fits in one: a deck made again between two reads
 * would come with a part of its old cards.
 */
function parentStart(index: IndexRow[], start: number, at: number) {
  let first = at;
  while (first > start && index[first - 1]!.parentId === index[at]!.parentId) first -= 1;
  return first;
}

/** One list's records in order, about 1 MB in memory at a time. */
async function* records(input: {
  list: JsonList; nested?: Nested; userId: string; began: Date; signal: AbortSignal; first: IndexRow[]; parent?: string;
}): AsyncGenerator<Found> {
  const { list, nested, userId, signal } = input;

  for (let index = input.first; index.length > 0;) {
    const more = index.length >= INDEX_ROWS && !list.orderBy;
    let whole = false;
    if (nested && more) {
      // The last parent may go on after this page: it is listed again with the
      // next one, unless it is alone here.
      const cut = parentStart(index, 0, index.length - 1);
      whole = cut > 0;
      if (whole) index = index.slice(0, cut);
    }

    for (let start = 0, end; start < index.length; start = end) {
      let bytes = index[start]!.bytes ?? 0;
      end = start + 1;
      while (end < index.length && end - start < PAGE_ROWS && (bytes += index[end]!.bytes ?? 0) <= PAGE_BYTES) end += 1;
      if (nested && end < index.length) {
        const cut = parentStart(index, start, end);
        if (cut > start) end = cut;
      }

      signal.throwIfAborted();
      const page = index.slice(start, end);
      const id = { in: page.map((entry) => entry.id) };
      const rows = new Map((await (nested ? nested.read(id, userId) : list.read({ userId, id }))).map((row) => [row.id, row]));

      for (const entry of page) {
        const row = rows.get(entry.id);
        rows.delete(entry.id);
        yield { index: entry, row };
      }
    }

    if (!more) return;
    signal.throwIfAborted();
    index = await readIndex(list, nested, userId, input.began, { ...index.at(-1)!, whole }, input.parent);
  }
}

/** Does this record's parent come before the one being written? */
const before = (child: IndexRow, parent: IndexRow) =>
  child.parentAt === parent.at ? child.parentId! < parent.id : child.parentAt! < parent.at;

const indented = (value: unknown, depth: number) =>
  JSON.stringify(value, null, 2).replaceAll("\n", `\n${"  ".repeat(depth)}`);

/** An object without its closing bracket, so more can be written into it. */
const open = (value: object, depth: number) => {
  const text = indented(value, depth);
  return text === "{}" ? "{" : text.slice(0, text.lastIndexOf("\n"));
};

/**
 * Reads what can be known at once, all of it at the same moment: the indexes
 * that say which records there are. Then writes `head`, and each list after it.
 */
export async function openLibrary(userId: string, began: Date, lists: JsonList[]) {
  const first = await Promise.all(lists.map(async (list) => ({
    list,
    index: await readIndex(list, undefined, userId, began),
    nested: await Promise.all((list.nested ?? []).map((nested) => readIndex(list, nested, userId, began))),
  })));

  return async function* write(head: object, signal: AbortSignal): AsyncGenerator<string> {
    const reading = { userId, began, signal };
    yield open(head, 0);

    for (const { list, index, nested: indexes } of first) {
      const inside = (list.nested ?? []).map((nested, n) => {
        const all = records({ ...reading, list, nested, first: indexes[n]! });
        return { key: nested.key, nested, all, next: undefined as IteratorResult<Found> | undefined };
      });
      let written = 0;
      yield `,\n  ${JSON.stringify(list.key)}: [`;

      for await (const { index: parent, row } of records({ ...reading, list, first: index })) {
        if (!row) continue;
        yield `${written++ ? "," : ""}\n    `;
        const value = list.write ? list.write(row as never) : row;
        if (inside.length === 0) {
          yield indented(value, 2);
          continue;
        }

        yield open(value, 2);
        for (const children of inside) {
          let count = 0;
          let gone = false;
          const child = (record: Row) => `${count++ ? "," : ""}\n        ${indented(record, 4)}`;
          yield `,\n      ${JSON.stringify(children.key)}: [`;
          children.next ??= await children.all.next();
          // Both come in the order of the parents, so one walk is enough. Those
          // of a parent that is no longer there are passed over.
          while (!children.next.done && before(children.next.value.index, parent)) children.next = await children.all.next();
          while (!children.next.done && children.next.value.index.parentId === parent.id) {
            if (children.next.value.row) yield child(children.next.value.row);
            else gone = true;
            children.next = await children.all.next();
          }
          // None left of those it had: a deck or quiz made again since the index
          // was read has new ones. All its old ids are behind us and none was
          // written, so nothing can come twice.
          if (gone && count === 0) {
            signal.throwIfAborted();
            const now = { ...reading, began: new Date(), list, nested: children.nested, parent: parent.id };
            const anew = await readIndex(list, children.nested, userId, now.began, undefined, parent.id);
            for await (const { row: fresh } of records({ ...now, first: anew })) if (fresh) yield child(fresh);
          }
          yield count ? "\n      ]" : "]";
        }
        yield "\n    }";
      }

      yield written ? "\n  ]" : "]";
    }

    yield "\n}";
  };
}
