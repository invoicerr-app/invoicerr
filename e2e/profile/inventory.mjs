// Lists, from the source, every method the profile is expected to cover: methods of @Injectable
// classes and of classes in *.service.ts / *.processor.ts, plus the classes they extend.
//
//   node inventory.mjs <backend dir> <inventory.json>
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative, resolve, sep } from 'node:path';

const [backend, out] = process.argv.slice(2);
if (!backend || !out) {
  console.error('usage: node inventory.mjs <backend dir> <inventory.json>');
  process.exit(1);
}
const root = resolve(backend);
const ts = createRequire(join(root, 'package.json'))('typescript');

const classes = [];
for (const name of readdirSync(join(root, 'src'), { recursive: true })) {
  if (!name.endsWith('.ts') || /\.(spec|d)\.ts$/.test(name) || name.split(sep).includes('__mocks__')) continue;
  const path = join(root, 'src', name);
  const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true);
  const file = relative(root, path).split(sep).join('/');
  const visit = (node) => {
    if (ts.isClassDeclaration(node) && node.name) classes.push({ node, file, source });
    ts.forEachChild(node, visit);
  };
  visit(source);
}

const decorated = (node, name) =>
  (ts.getDecorators(node) ?? []).some((d) => d.expression.expression?.getText() === name);
const included = new Set(
  classes.filter(
    ({ node, file }) =>
      !decorated(node, 'Controller') && (/\.(service|processor)\.ts$/.test(file) || decorated(node, 'Injectable')),
  ),
);
for (const item of included) {
  for (const clause of item.node.heritageClauses ?? []) {
    if (clause.token !== ts.SyntaxKind.ExtendsKeyword) continue;
    const parent = clause.types[0].expression.getText();
    for (const candidate of classes) if (candidate.node.name.text === parent) included.add(candidate);
  }
}

const has = (node, kind) => (ts.getModifiers(node) ?? []).some((m) => m.kind === kind);
const methods = [];
for (const { node, file } of included) {
  const exported = has(node, ts.SyntaxKind.ExportKeyword);
  for (const member of node.members) {
    const arrow =
      ts.isPropertyDeclaration(member) &&
      member.initializer &&
      (ts.isArrowFunction(member.initializer) || ts.isFunctionExpression(member.initializer));
    if (!arrow && !(ts.isMethodDeclaration(member) && member.body)) continue;
    let reason;
    if (arrow) reason = 'function held in a class field';
    else if (ts.isPrivateIdentifier(member.name)) reason = '#private method';
    else if (!exported) reason = 'class not exported';
    methods.push({
      key: `${file}#${node.name.text}.${member.name.getText()}`,
      private: has(member, ts.SyntaxKind.PrivateKeyword) || ts.isPrivateIdentifier(member.name),
      reason,
    });
  }
}
methods.sort((a, b) => a.key.localeCompare(b.key));
writeFileSync(out, JSON.stringify({ classes: included.size, methods }, null, 2));
console.log(`inventory: ${methods.length} methods in ${included.size} classes`);
