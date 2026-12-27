import { readFileSync, readdirSync } from 'node:fs';
import { Miniflare } from 'miniflare';

export async function applyMigrations(db: D1Database, names?: string[]) {
  const directory = new URL('../migrations/', import.meta.url);
  for (const name of names ??
    readdirSync(directory)
      .filter((file) => file.endsWith('.sql'))
      .sort()) {
    const sql = readFileSync(new URL(name, directory), 'utf8');
    // Trigger bodies can contain several INSERT/UPDATE statements and nested CASEs.
    const statements: string[] = [];
    let start = 0,
      depth = 0,
      trigger = false;
    const tokens = /--[^\n]*|\/\*[\s\S]*?\*\/|'(?:''|[^'])*'|"(?:""|[^"])*"|\b[A-Za-z_]+\b|;/g;
    for (const match of sql.matchAll(tokens)) {
      const token = match[0].toUpperCase();
      if (token === 'TRIGGER') trigger = true;
      if (trigger && (token === 'BEGIN' || token === 'CASE')) depth++;
      if (trigger && token === 'END') depth--;
      if (token === ';' && (!trigger || depth === 0)) {
        statements.push(sql.slice(start, match.index! + 1));
        start = match.index! + 1;
        trigger = false;
        depth = 0;
      }
    }
    await db.batch(statements.map((statement) => db.prepare(statement)));
  }
}

export async function testDatabase() {
  const mf = new Miniflare({
    modules: true,
    script: 'export default {fetch(){return new Response("test")}}',
    compatibilityDate: '2025-10-01',
    d1Databases: ['DB'],
  });
  const db = (await mf.getD1Database('DB')) as unknown as D1Database;
  return { mf, db };
}
