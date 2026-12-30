import { readdirSync, readFileSync } from "node:fs";
import { posix } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

// Outside ordinary chat messages, no click spends a credit the student wasn't
// shown first, or more than they were shown, and a failed run is free. A chat
// message shows only a guide. The meter itself never charges more than a turn
// holds (usage-meter.test.ts), so this reads every call that takes credits for the rest.

const METER = "src/features/usage/server/meter";
const RUNS = new Set(["runMetered", "beginMeteredTurn"]);
const HOW_TO_FIX = [
  "A click that spends credits has to show its price first. In the same function as the call:",
  "1. Before it: if (estimate.credits > parseQuotedCredits(quoted)) return PRICE_CHANGED_MESSAGE and the new price.",
  "2. In the call's options: storeChargedCredits: true and, for runMetered, waiveOnFailure: true.",
  "   With beginMeteredTurn, give every settle() a `waive` that is true when the student got nothing.",
  "3. Save the result inside the metered work, so a failed save is free.",
  "src/features/documents/actions/summaries.ts is a short example. Only an ordinary chat message may go on CHAT_MESSAGES instead, and it still needs storeChargedCredits.",
].join("\n");

/** Calls with no price to agree to. Ordinary chat messages only: ask before adding anything else. */
const CHAT_MESSAGES: Record<string, { calls: number; reason: string; pricedWhen?: string }> = {
  "app/api/study-partner/messages/route.ts": {
    calls: 1, reason: "A Study Partner message. The line under the box says what one can cost.",
  },
  "app/api/research/messages/route.ts": {
    calls: 1, reason: "A project chat message. Asking again uses the same call, and its price has to be checked before it.",
    pricedWhen: "askAgain",
  },
  "src/features/study-partner/actions/study-partner.ts": {
    calls: 1, reason: "A Study Partner message sent by a form that no page shows any more.",
  },
};

/** Section Draft stores what it used: the usage panel takes what it went over off section writing. */
const OWN_STORED_CREDITS: Record<string, string> = {
  "src/features/research/server/generate-section-draft.ts": "mode !== DraftAssistMode.DRAFT",
};

type File = { path: string; text: string };
type Exceptions = typeof CHAT_MESSAGES;
type Call = { file: string; line: number; name: string; problems: string[]; chat: boolean; pricedWhen: (condition: string) => boolean };
const NO_STORED_CHARGE = "no storeChargedCredits: true";

const bare = (node: ts.Expression): ts.Expression =>
  ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isAwaitExpression(node)
    ? bare(node.expression) : node;

/** The module a file means by an import path, without its extension. */
function moduleOf(path: string, specifier: string) {
  const full = specifier.startsWith(".") ? posix.join(posix.dirname(path), specifier) : specifier.replace(/^@\//, "");
  return full.replace(/\.[jt]sx?$/, "");
}

const statementsOf = (node: ts.Node): readonly ts.Statement[] | null =>
  ts.isBlock(node) || ts.isSourceFile(node) || ts.isCaseClause(node) || ts.isDefaultClause(node) ? node.statements : null;

/** What a name stands for where it is used: a const's value or a function. Null for anything that can change. */
function meaning(name: ts.Identifier): ts.Expression | ts.FunctionDeclaration | null {
  for (let scope: ts.Node = name.parent; scope; scope = scope.parent) {
    for (const statement of statementsOf(scope) ?? []) {
      if (ts.isFunctionDeclaration(statement) && statement.name?.text === name.text) return statement;
      if (!ts.isVariableStatement(statement)) continue;
      const found = statement.declarationList.declarations.find((entry) => ts.isIdentifier(entry.name) && entry.name.text === name.text);
      if (found) return statement.declarationList.flags & ts.NodeFlags.Const ? found.initializer ?? null : null;
    }
    if (ts.isFunctionLike(scope) && scope.parameters.some((entry) => entry.name.getText() === name.text)) return null;
  }
  return null;
}

/** The options a call is given, or null when they can't be read from the file. */
function optionsOf(node: ts.Expression | undefined): Map<string, ts.Expression> | null {
  if (!node) return null;
  const value = bare(node);
  if (ts.isIdentifier(value)) {
    const found = meaning(value);
    return found && !ts.isFunctionDeclaration(found) ? optionsOf(found) : null;
  }
  if (ts.isCallExpression(value) && ts.isIdentifier(value.expression)) {
    const made = meaning(value.expression);
    const only = made && ts.isFunctionDeclaration(made) && made.body?.statements.length === 1 ? made.body.statements[0] : null;
    return only && ts.isReturnStatement(only) ? optionsOf(only.expression) : null;
  }
  if (!ts.isObjectLiteralExpression(value)) return null;

  const options = new Map<string, ts.Expression>();
  for (const property of value.properties) {
    if (ts.isPropertyAssignment(property)) options.set(property.name.getText(), property.initializer);
    else if (ts.isShorthandPropertyAssignment(property)) options.set(property.name.text, property.name);
    else if (ts.isSpreadAssignment(property)) {
      const spread = optionsOf(property.expression);
      // It could hold anything, so nothing written before it can be relied on.
      if (!spread) options.clear();
      else for (const [key, entry] of spread) options.set(key, entry);
    } else return null;
  }
  return options;
}

const isTrue = (node: ts.Expression | undefined) => Boolean(node && bare(node).kind === ts.SyntaxKind.TrueKeyword);

/** The shown price, read by the shared parser. Anything unreadable has to count as 0. */
function isShownPrice(node: ts.Expression): boolean {
  const value = bare(node);
  if (ts.isCallExpression(value)) return ts.isIdentifier(value.expression) && value.expression.text === "parseQuotedCredits";
  if (ts.isConditionalExpression(value)) {
    const branches = [bare(value.whenTrue), bare(value.whenFalse)];
    return branches.some(isShownPrice) && branches.every((entry) => isShownPrice(entry) || entry.getText() === "0");
  }
  const found = ts.isIdentifier(value) ? meaning(value) : null;
  return Boolean(found && !ts.isFunctionDeclaration(found) && isShownPrice(found));
}

const parts = (node: ts.Expression): ts.Expression[] => {
  const value = bare(node);
  return ts.isBinaryExpression(value) && value.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
    ? [...parts(value.left), ...parts(value.right)] : [value];
};

const isPriceCheck = (node: ts.Expression) => ts.isBinaryExpression(node) && (
  (node.operatorToken.kind === ts.SyntaxKind.GreaterThanToken && isShownPrice(node.right)) ||
  (node.operatorToken.kind === ts.SyntaxKind.LessThanToken && isShownPrice(node.left)));

function leaves(statement: ts.Statement | undefined): boolean {
  return Boolean(statement && (ts.isBlock(statement) ? leaves(statement.statements.at(-1))
    : ts.isReturnStatement(statement) || ts.isThrowStatement(statement)));
}

/** Whether nothing gets past this statement when today's price is above the shown one. */
function stopsAtHigherPrice(statement: ts.Statement, known: Set<string>): boolean {
  if (ts.isTryStatement(statement)) {
    return leaves(statement.catchClause?.block) && statement.tryBlock.statements.some((entry) => stopsAtHigherPrice(entry, known));
  }
  if (!ts.isIfStatement(statement) || !leaves(statement.thenStatement)) return false;
  const conditions = parts(statement.expression);
  // `asking && price > shown` counts only for a call that runs when `asking`.
  return conditions.some(isPriceCheck) && conditions.every((entry) => isPriceCheck(entry) || known.has(entry.getText()));
}

/** `when` is a condition taken to hold: a check that applies only then counts. */
function checksThePriceFirst(call: ts.Node, when?: string): boolean {
  const known = new Set<string>(when === undefined ? [] : [when]);
  for (let node = call; node.parent; node = node.parent) {
    const { parent } = node;
    if (ts.isConditionalExpression(parent) && parent.whenTrue === node) parts(parent.condition).forEach((entry) => known.add(entry.getText()));
    if (ts.isIfStatement(parent) && parent.thenStatement === node) parts(parent.expression).forEach((entry) => known.add(entry.getText()));
    const statements = statementsOf(parent);
    if (statements?.slice(0, statements.indexOf(node as ts.Statement)).some((entry) => stopsAtHigherPrice(entry, known))) return true;
  }
  return false;
}

/** Whether every settle of the turn this call begins says when it is free. */
function settlesFreeOnFailure(call: ts.Node): boolean {
  let node = call.parent;
  while (ts.isAwaitExpression(node) || ts.isParenthesizedExpression(node) || ts.isConditionalExpression(node)) node = node.parent;
  const turn = ts.isVariableDeclaration(node) ? node.name : ts.isBinaryExpression(node) ? node.left : null;
  if (!turn || !ts.isIdentifier(turn)) return false;

  let scope: ts.Node = call;
  while (!ts.isFunctionLike(scope) && scope.parent) scope = scope.parent;
  const settles: boolean[] = [];
  (function visit(entry: ts.Node) {
    if (ts.isCallExpression(entry) && entry.expression.getText() === `${turn.text}.settle`) {
      const waive = optionsOf(entry.arguments[0])?.get("waive");
      settles.push(Boolean(waive && waive.kind !== ts.SyntaxKind.FalseKeyword));
    }
    ts.forEachChild(entry, visit);
  })(scope);
  return settles.length > 0 && settles.every(Boolean);
}

function problemsOf(path: string, call: ts.CallExpression, name: string): string[] {
  const options = optionsOf(call.arguments[0]);
  const stored = options?.get("storeChargedCredits");
  const ownStored = Object.hasOwn(OWN_STORED_CREDITS, path) && stored?.getText() === OWN_STORED_CREDITS[path];

  return [
    ...(checksThePriceFirst(call) ? [] : ["nothing checks the shown price before it"]),
    ...(isTrue(stored) || ownStored ? [] : [NO_STORED_CHARGE]),
    ...(name === "runMetered"
      ? isTrue(options?.get("waiveOnFailure")) ? [] : ["no waiveOnFailure: true"]
      : settlesFreeOnFailure(call) ? [] : ["a settle() without `waive`"]),
  ];
}

/** Every direct call, and every other use of the two functions, which could hide one. */
function readRuns({ path, text }: File): { calls: Call[]; hidden: string[] } {
  const kind = /x$/.test(path) ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, kind);
  const calls: Call[] = [];
  const hidden: string[] = [];
  const lineOf = (node: ts.Node) => source.getLineAndCharacterOfPosition(node.getStart()).line + 1;
  const hide = (node: ts.Node, what: string) => hidden.push(`${path}:${lineOf(node)} ${what}`);
  const isMeter = (node: ts.Node | undefined) => Boolean(node && ts.isStringLiteralLike(node) && moduleOf(path, node.text) === METER);

  (function visit(node: ts.Node) {
    if (ts.isImportDeclaration(node) && isMeter(node.moduleSpecifier)) {
      const bindings = node.importClause?.namedBindings;
      if (bindings && ts.isNamespaceImport(bindings)) hide(node, "imports the whole meter under another name");
      if (bindings && ts.isNamedImports(bindings)) {
        for (const entry of bindings.elements) {
          if (entry.propertyName && RUNS.has(entry.propertyName.text)) hide(entry, `renames ${entry.propertyName.text}`);
        }
      }
      return;
    }
    if (ts.isExportDeclaration(node) && isMeter(node.moduleSpecifier)) {
      const names = node.exportClause && ts.isNamedExports(node.exportClause)
        ? node.exportClause.elements.map((entry) => (entry.propertyName ?? entry.name).text) : null;
      if (!names || names.some((name) => RUNS.has(name))) hide(node, "re-exports the meter");
      return;
    }
    if (ts.isCallExpression(node) && isMeter(node.arguments[0]) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword || node.expression.getText() === "require")) {
      hide(node, "loads the meter while running");
    }
    if (ts.isIdentifier(node) && RUNS.has(node.text) && !ts.isTypeQueryNode(node.parent)) {
      const { parent } = node;
      if (ts.isCallExpression(parent) && parent.expression === node) {
        const feature = optionsOf(parent.arguments[0])?.get("feature");
        calls.push({
          file: path, line: lineOf(node), name: node.text, problems: problemsOf(path, parent, node.text),
          chat: feature?.getText() === "UsageFeature.CHAT", pricedWhen: (condition) => checksThePriceFirst(parent, condition),
        });
      } else hide(node, `uses ${node.text} without calling it, so another name could spend credits`);
    }
    ts.forEachChild(node, visit);
  })(source);

  return { calls, hidden };
}

/** What is wrong, one line each, and how to put it right. Empty when every run is priced. */
function unpricedRuns(files: File[], exceptions: Exceptions = {}): string {
  const read = files.map(readRuns);
  const wrong = read.flatMap(({ hidden }) => hidden.map((entry) => `${entry}. Import and call it by its own name.`));

  for (const [index, { calls }] of read.entries()) {
    const { path } = files[index]!;
    const { calls: allowed = 0, pricedWhen } = Object.hasOwn(exceptions, path) ? exceptions[path]! : {};
    const failing = calls.filter(({ problems }) => problems.length > 0);
    if (pricedWhen !== undefined && !failing.every((call) => call.pricedWhen(pricedWhen))) wrong.push(`${path}: nothing checks the shown price when ${pricedWhen}`);
    if (failing.length === allowed && failing.every(({ chat, problems }) => chat && !problems.includes(NO_STORED_CHARGE))) continue;
    if (allowed > 0) wrong.push(`${path} may hold ${allowed} ordinary chat message (UsageFeature.CHAT), stored at its charge, and nothing else unpriced; it has ${failing.length} unpriced:`);
    wrong.push(...failing.map(({ file, line, name, problems }) => `${file}:${line} ${name}: ${problems.join("; ")}`));
  }
  for (const path of Object.keys(exceptions)) {
    if (!files.some((file) => file.path === path)) wrong.push(`${path} is on CHAT_MESSAGES but is gone. Take it off.`);
  }

  return wrong.length > 0 ? [...wrong, "", HOW_TO_FIX].join("\n") : "";
}

function appFiles(): File[] {
  return ["src", "app"].flatMap((folder) => (readdirSync(folder, { recursive: true }) as string[])
    .map((name) => `${folder}/${name.replaceAll("\\", "/")}`)
    .filter((path) => /\.[cm]?[jt]sx?$/.test(path)))
    .map((path) => ({ path, text: readFileSync(path, "utf8") }));
}

describe("every AI run in the app", () => {
  const files = appFiles();
  const everyCall = () => files.filter(({ path }) => path !== `${METER}.ts`).flatMap((file) => readRuns(file).calls);

  it("shows its price first, never costs more, and is free when it fails", () => {
    expect(unpricedRuns(files.filter(({ path }) => path !== `${METER}.ts`), CHAT_MESSAGES)).toBe("");
  });

  it("is found by this test", () => {
    const calls = everyCall();
    expect(calls.length).toBeGreaterThanOrEqual(20);
    expect(calls.map(({ file }) => file)).toEqual(expect.arrayContaining([
      ...Object.keys(CHAT_MESSAGES), ...Object.keys(OWN_STORED_CREDITS), "src/features/study-partner/server/accept-quiz-offer.ts",
    ]));
  });

  it("goes through the meter's own two functions, with no third one beside them", () => {
    const meter = readRuns(files.find(({ path }) => path === `${METER}.ts`)!);
    // Their two declarations, and runMetered beginning its own turn.
    expect(meter.hidden).toHaveLength(2);
    expect(meter.calls.map(({ name }) => name)).toEqual(["beginMeteredTurn"]);
  });
});

describe("what this test refuses", () => {
  const imports = `import { beginMeteredTurn, runMetered } from "@/src/features/usage/server/meter";\n`;
  const check = `if (estimate.credits > parseQuotedCredits(form.get("quotedCredits"))) { return { quote: estimate.credits }; }`;
  const options = `feature: UsageFeature.QUIZ, estimate, storeChargedCredits: true, waiveOnFailure: true`;
  const run = `await runMetered({ ${options} }, work);`;
  const action = (body: string, name = "go") => `export async function ${name}(form) { const estimate = price(); ${body} }\n`;
  const good = imports + action(check + run);
  const judge = (text: string, path = "src/a.ts", exceptions?: Exceptions) => unpricedRuns([{ path, text }], exceptions);

  it("lets a priced run through, however it is laid out", () => {
    expect(judge(good)).toBe("");
    expect(judge(imports + action(`try { const shown = parseQuotedCredits(q);
      if (shown < estimate.credits) return no;
      const input = { ${options} }; /* anything */ return await runMetered(
        input, work); } catch { return no; }`))).toBe("");
    expect(judge(`${imports}function meter(estimate) { return { ${options} }; }\n${action(`${check} await runMetered(meter(estimate), work);`)}`)).toBe("");
  });

  it("an unpriced call, and says what to do", () => {
    const message = judge(imports + action(run));
    expect(message).toContain("src/a.ts:2 runMetered: nothing checks the shown price before it");
    expect(message).toContain("parseQuotedCredits(quoted)");
    expect(message).toContain("CHAT_MESSAGES");
  });

  it.each(["storeChargedCredits", "waiveOnFailure"])("a call without %s", (option) => {
    for (const other of ["", `${option}: false,`, `${option}: maybe,`, `// ${option}: true,\n`]) {
      expect(judge(good.replace(`${option}: true`, other).replace(/,\s*,/g, ","))).toContain(`no ${option}: true`);
    }
  });

  it("a second, unpriced call in a priced file", () => {
    const message = judge(good + action(run, "other"));
    expect(message).toContain("src/a.ts:3 runMetered");
    expect(message).not.toContain("src/a.ts:2");
  });

  it("a new file", () => {
    const message = unpricedRuns([{ path: "src/a.ts", text: good }, { path: "app/api/new/route.ts", text: imports + action(run) }]);
    expect(message).toContain("app/api/new/route.ts:2");
    expect(message).not.toContain("src/a.ts");
  });

  it.each([
    ["after the call", run + check],
    ["that doesn't stop it", check.replace("return { quote: estimate.credits };", "log();") + run],
    ["in a comment", `// ${check}\n${run}`],
    ["the wrong way round", check.replaceAll(">", "<") + run],
    ["without the shared parser", check.replace("parseQuotedCredits", "Number") + run],
    ["that only sometimes applies", check.replace("if (", "if (asking && ") + run],
    ["in a branch the call isn't in", `if (asking) { ${check} } ${run}`],
    ["whose unreadable price means any price", `const shown = ok ? parseQuotedCredits(q) : Infinity; if (estimate.credits > shown) return no; ${run}`],
  ])("a price check %s", (_, body) => {
    expect(judge(imports + action(body))).toContain("nothing checks the shown price before it");
  });

  it("options it can't read, or that something later can undo", () => {
    expect(judge(imports + action(`${check} await runMetered({ ${options}, ...more }, work);`))).toContain("no storeChargedCredits: true");
    expect(judge(imports + action(`${check} let input = { ${options} }; await runMetered(input, work);`))).toContain("no storeChargedCredits: true");
    // A wrapper: the price and the promise are up to whoever calls it.
    expect(judge(`${imports}export const spend = (input, work) => runMetered(input, work);`)).toContain("nothing checks the shown price");
  });

  it("a turn that a failure still charges", () => {
    const begin = `${check} const turn = await beginMeteredTurn({ ${options} });`;
    expect(judge(imports + action(`${begin} await turn.settle({ waive: !made });`))).toBe("");
    for (const settle of ["", "await turn.settle();", "await turn.settle({ waive: false });", "await turn.settle({ waive: !made }); await turn.settle();"]) {
      expect(judge(imports + action(`${begin} ${settle}`))).toContain("a settle() without `waive`");
    }
  });

  it.each([
    ["a renamed import", `import { runMetered as spend } from "@/src/features/usage/server/meter";`],
    ["a relative one", `import { beginMeteredTurn as spend } from "./features/usage/server/meter";`],
    ["the whole module", `import * as meter from "@/src/features/usage/server/meter";`],
    ["a dynamic import", `const meter = await import("@/src/features/usage/server/meter");`],
    ["a re-export", `export { runMetered } from "@/src/features/usage/server/meter";`],
    ["a re-export of everything", `export * from "@/src/features/usage/server/meter";`],
    ["a local re-export", `${imports}export { runMetered as spend };`],
    ["another name", `${imports}const spend = runMetered;`],
    ["handing it on", `${imports}wrap(runMetered);`],
  ])("%s, which could hide a call", (_, text) => {
    expect(judge(text)).toContain("Import and call it by its own name.");
  });

  it("anything but one chat message in a file on the list", () => {
    const list = { "src/chat.ts": { calls: 1, reason: "chat" } };
    const message = imports + action("await runMetered({ feature: UsageFeature.CHAT, estimate, storeChargedCredits: true }, work);");
    expect(judge(message, "src/chat.ts", list)).toBe("");
    expect(judge(message.replace(", storeChargedCredits: true", ""), "src/chat.ts", list)).toContain("no storeChargedCredits: true");
    expect(judge(message + action(check + run, "priced"), "src/chat.ts", list)).toBe("");
    expect(judge(message + action(run, "other"), "src/chat.ts", list)).toContain("it has 2 unpriced");
    expect(judge(imports + action(run), "src/chat.ts", list)).toContain("nothing else unpriced");
    // One call for both: the price still has to be checked when there is one.
    const both = { "src/chat.ts": { ...list["src/chat.ts"], pricedWhen: "asking" } };
    const asking = check.replace("if (", "if (asking && ");
    expect(judge(message.replace("await runMetered", `${asking} await runMetered`), "src/chat.ts", both)).toBe("");
    expect(judge(message, "src/chat.ts", both)).toContain("nothing checks the shown price when asking");
    // An entry nothing needs any more.
    expect(judge(good, "src/chat.ts", list)).toContain("it has 0 unpriced");
    expect(judge(good, "src/a.ts", list)).toContain("src/chat.ts is on CHAT_MESSAGES but is gone");
  });
});
