// Flags the statements in a Prisma migration that break the previous release while it still serves
// traffic: migrations run at api boot, so during a rolling deploy the old pods keep running against
// the new schema. See documentation/docs/developer-guide/database-migrations.md.
//
//   node check.mjs <migration.sql>...
//
// Exits 1 when a file contains one, unless ALLOW_CONTRACT=true (the `migration-contract` label).
import { readFileSync } from 'node:fs';

function stripCommentsAndStrings(sql) {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\n]*/g, ' ')
    .replace(/'(?:[^']|'')*'/g, "''");
}

// Top-level commas only: `ADD COLUMN "a" DECIMAL(10,2) NOT NULL, ADD COLUMN ...` is two clauses.
function splitClauses(statement) {
  const clauses = [];
  let depth = 0;
  let current = '';
  for (const ch of statement) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) {
      clauses.push(current.trim());
      current = '';
    } else current += ch;
  }
  if (current.trim()) clauses.push(current.trim());
  return clauses;
}

const IDENT = '(?:"[^"]+"|[A-Z_][A-Z0-9_$]*)';
const QUALIFIED = `${IDENT}(?:\\.${IDENT})?`;

export function findDestructive(sql) {
  const findings = [];
  const statements = stripCommentsAndStrings(sql)
    .split(';')
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  for (const statement of statements) {
    const upper = statement.toUpperCase();
    const add = (reason) => findings.push({ reason, statement });

    if (/^DROP TABLE\b/.test(upper)) add('drops a table');
    if (/^DROP TYPE\b/.test(upper)) add('drops a type');
    if (new RegExp(`^ALTER TYPE ${QUALIFIED} RENAME\\b`).test(upper)) add('renames a type or one of its values');

    const alterTable = new RegExp(`^ALTER TABLE (?:IF EXISTS )?(?:ONLY )?${QUALIFIED} (.*)$`).exec(upper);
    if (!alterTable) continue;
    if (/^RENAME TO\b/.test(alterTable[1])) add('renames a table');
    if (new RegExp(`^RENAME (?:COLUMN )?${IDENT} TO\\b`).test(alterTable[1]) && !/^RENAME CONSTRAINT\b/.test(alterTable[1])) {
      add('renames a column');
    }
    for (const clause of splitClauses(alterTable[1])) {
      if (/^DROP COLUMN\b/.test(clause)) add('drops a column');
      if (/^ALTER (?:COLUMN )?\S+ SET NOT NULL\b/.test(clause)) add('makes an existing column NOT NULL');
      if (/^ALTER (?:COLUMN )?\S+ (?:SET DATA )?TYPE\b/.test(clause)) add("changes a column's type");
      if (
        /^ADD (?:COLUMN )?/.test(clause) &&
        !/^ADD (?:CONSTRAINT|PRIMARY KEY|UNIQUE|FOREIGN KEY|CHECK)\b/.test(clause) &&
        /\bNOT NULL\b/.test(clause) &&
        !/\bDEFAULT\b|\b(?:SMALL|BIG)?SERIAL\b|\bGENERATED\b/.test(clause)
      ) {
        add('adds a NOT NULL column without a default');
      }
    }
  }
  return findings;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const files = process.argv.slice(2);
  const allowed = process.env.ALLOW_CONTRACT === 'true';
  let total = 0;
  for (const file of files) {
    for (const { reason, statement } of findDestructive(readFileSync(file, 'utf8'))) {
      total++;
      const level = allowed ? 'warning' : 'error';
      console.log(`::${level} file=${file}::Migration ${reason}: ${statement.slice(0, 200)}`);
    }
  }
  console.log(`${files.length} migration file(s) checked, ${total} destructive statement(s).`);
  if (total && !allowed) {
    console.log(
      'The previous release still runs against this schema during a rolling deploy. Split the change ' +
        '(expand now, contract in a later release) or, once the code that used it is gone from the ' +
        'previous release, add the `migration-contract` label.',
    );
    process.exit(1);
  }
}
