import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";

// Everything else under app/ must go through currentUser.
const open = new Set(["app/sign-in/page.tsx", "app/sign-in/actions.ts#signIn", "app/sign-in/actions.ts#createSignIn"]);
const root = fileURLToPath(new URL("../../", import.meta.url));

const parse = (name, text) => ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const exported = (node) => node.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword);
const isDefault = (node) => node.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.DefaultKeyword);
const directive = (node) => ts.isExpressionStatement(node) && ts.isStringLiteral(node.expression) && node.expression.text === "use server";

// A call inside try would have its redirect caught.
function calls(node, names) {
  if (ts.isTryStatement(node)) return false;
  if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && names.has(node.expression.text)) return true;
  return ts.forEachChild(node, (child) => calls(child, names) || undefined) ?? false;
}

function unguarded(path, source) {
  const functions = source.statements.filter(ts.isFunctionDeclaration);
  const fromSession = source.statements.some((node) => ts.isImportDeclaration(node) && /server\/session$/.test(node.moduleSpecifier.text) &&
    node.importClause?.namedBindings?.elements?.some((element) => element.name.text === "currentUser" && !element.propertyName));
  const guards = new Set(fromSession ? ["currentUser"] : []);
  // Local helpers that call it count, however deep.
  for (let size = -1; size !== guards.size;) {
    size = guards.size;
    for (const node of functions) if (node.body && calls(node.body, guards)) guards.add(node.name.text);
  }
  const bad = [];
  const serverFile = source.statements.length > 0 && directive(source.statements[0]);
  if (serverFile) {
    for (const node of source.statements) {
      if (ts.isTypeAliasDeclaration(node) || ts.isInterfaceDeclaration(node)) continue;
      // Any other shape of export could be an action this check cannot read.
      if (ts.isExportDeclaration(node) || ts.isExportAssignment(node) || (exported(node) && !ts.isFunctionDeclaration(node))) {
        bad.push(path + "#unreadable export");
      } else if (exported(node) && !guards.has(node.name.text)) bad.push(`${path}#${node.name.text}`);
    }
  }
  if (/\/(page|route|default)\.[tj]sx?$/.test(path)) {
    const handlers = functions.filter((node) => exported(node) && (isDefault(node) || /\/route\./.test(path)));
    if (!handlers.length || !handlers.every((node) => guards.has(node.name.text))) bad.push(path);
  }
  const inline = (node) => (!serverFile && directive(node)) || (ts.forEachChild(node, (child) => inline(child) || undefined) ?? false);
  if (!serverFile && inline(source)) bad.push(path + "#inline server action");
  return bad.filter((name) => !open.has(name));
}

function files(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? files(path) : /\.[tj]sx?$/.test(entry.name) ? [path] : [];
  });
}

test("every page and server action asks who is signed in", () => {
  const paths = ["app", "components", "lib", "server"].flatMap((name) => files(join(root, name)));
  const found = paths.flatMap((path) => {
    const name = relative(root, path).replaceAll("\\", "/");
    return unguarded(name, parse(name, readFileSync(path, "utf8")));
  });
  assert.ok(paths.length > 30);
  assert.deepEqual(found, []);
});

test("the check notices a missing, swallowed or unreadable guard", () => {
  const session = 'import { currentUser } from "../../server/session";\n';
  const check = (path, text) => unguarded(path, parse(path, text));
  assert.deepEqual(check("app/x/page.tsx", "export default async function Page() {}"), ["app/x/page.tsx"]);
  assert.deepEqual(check("app/x/page.tsx", session + "export default async function Page() { await currentUser(); }"), []);
  assert.deepEqual(check("app/x/actions.ts", '"use server";\n' + session + `
    async function helper() { await currentUser(); }
    export async function good() { await helper(); }
    export async function bad() {}
    export async function swallowed() { try { await currentUser(); } catch {} }
    export const arrow = async () => {};
  `), ["app/x/actions.ts#bad", "app/x/actions.ts#swallowed", "app/x/actions.ts#unreadable export"]);
  assert.deepEqual(check("components/x.tsx", 'export function X() { async function go() { "use server"; } return go; }'),
    ["components/x.tsx#inline server action"]);
});
