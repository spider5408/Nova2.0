import fs from 'fs'
import path from 'path'
import { createRequire } from 'module'
import initSqlJs, { type Database as SqlJsDatabase } from 'sql.js'
import { drizzle, type SQLJsDatabase } from 'drizzle-orm/sql-js'
import * as schema from './schema'

export type NovaDB = SQLJsDatabase<typeof schema>

interface DbHandle {
  db: NovaDB
  raw: SqlJsDatabase
  file: string | null
  lastChanges: number
  timer: NodeJS.Timeout | null
}

let handle: DbHandle | null = null

function locateWasm(): string {
  const req = createRequire(typeof __filename !== 'undefined' ? __filename : path.join(process.cwd(), 'index.js'))
  const resolved = req.resolve('sql.js/dist/sql-wasm.wasm')
  // In a packaged app the wasm is unpacked next to app.asar.
  return resolved.replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep)
}

/**
 * Open (or create) the SQLite database. sql.js runs SQLite as WebAssembly, so no native
 * module rebuild is needed on Windows. Changes are flushed to disk atomically.
 * Pass `file = null` for an in-memory database (tests).
 */
export async function openDatabase(file: string | null): Promise<NovaDB> {
  const SQL = await initSqlJs({ locateFile: () => locateWasm() })
  let raw: SqlJsDatabase
  if (file && fs.existsSync(file)) {
    raw = new SQL.Database(fs.readFileSync(file))
  } else {
    raw = new SQL.Database()
  }
  raw.exec('PRAGMA foreign_keys = OFF;')
  raw.exec(schema.DDL)
  const db = drizzle(raw, { schema })
  handle = { db, raw, file, lastChanges: totalChanges(raw), timer: null }
  if (file) {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    flush()
    handle.timer = setInterval(() => {
      if (handle && totalChanges(handle.raw) !== handle.lastChanges) flush()
    }, 1500)
  }
  return db
}

function totalChanges(raw: SqlJsDatabase): number {
  const res = raw.exec('SELECT total_changes()')
  return Number(res[0]?.values[0]?.[0] ?? 0)
}

/** Write the database to disk atomically (temp file + rename). */
export function flush(): void {
  if (!handle?.file) return
  const data = handle.raw.export()
  const tmp = handle.file + '.tmp'
  fs.writeFileSync(tmp, Buffer.from(data))
  fs.renameSync(tmp, handle.file)
  handle.lastChanges = totalChanges(handle.raw)
}

export function getDb(): NovaDB {
  if (!handle) throw new Error('Database not opened')
  return handle.db
}

export function getRaw(): SqlJsDatabase {
  if (!handle) throw new Error('Database not opened')
  return handle.raw
}

export function closeDatabase(): void {
  if (!handle) return
  if (handle.timer) clearInterval(handle.timer)
  flush()
  handle.raw.close()
  handle = null
}

/** Keep a rolling set of daily backups next to the database file. */
export function backupDatabase(keep = 7): string | null {
  if (!handle?.file) return null
  flush()
  const dir = path.join(path.dirname(handle.file), 'backups')
  fs.mkdirSync(dir, { recursive: true })
  const stamp = new Date().toISOString().slice(0, 10)
  const target = path.join(dir, `nova-${stamp}.db`)
  if (!fs.existsSync(target)) fs.copyFileSync(handle.file, target)
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.startsWith('nova-') && f.endsWith('.db'))
    .sort()
  while (files.length > keep) {
    const f = files.shift()!
    fs.rmSync(path.join(dir, f), { force: true })
  }
  return target
}

export { schema }
