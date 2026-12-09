import { desc, eq } from 'drizzle-orm'
import { getDb, schema } from '../db'
import { bus } from '../events'
import type { Note } from '@shared/types'
import { now, uid } from '../util'

const changed = (): void => bus.ui({ type: 'data.changed', entity: 'notes' })

export const notes = {
  list(): Note[] {
    return getDb().select().from(schema.notes).orderBy(desc(schema.notes.pinned), desc(schema.notes.updatedAt)).all()
  },
  get(id: string): Note | null {
    return getDb().select().from(schema.notes).where(eq(schema.notes.id, id)).get() ?? null
  },
  create(input: Partial<Note> & { title: string }): Note {
    const t = now()
    const note: Note = {
      id: uid(),
      title: input.title,
      content: input.content ?? '',
      folder: input.folder ?? '',
      tags: input.tags ?? [],
      pinned: input.pinned ?? false,
      favorite: input.favorite ?? false,
      createdAt: t,
      updatedAt: t
    }
    getDb().insert(schema.notes).values(note).run()
    if (note.folder) notes.addFolder(note.folder)
    changed()
    return note
  },
  update(id: string, patch: Partial<Omit<Note, 'id' | 'createdAt'>>): Note | null {
    getDb()
      .update(schema.notes)
      .set({ ...patch, updatedAt: now() })
      .where(eq(schema.notes.id, id))
      .run()
    if (patch.folder) notes.addFolder(patch.folder)
    changed()
    return notes.get(id)
  },
  delete(id: string): void {
    getDb().delete(schema.notes).where(eq(schema.notes.id, id)).run()
    changed()
  },
  search(query: string): Note[] {
    const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
    if (!terms.length) return notes.list()
    return notes
      .list()
      .map((n) => {
        const hay = `${n.title}\n${n.content}\n${n.tags.join(' ')}\n${n.folder}`.toLowerCase()
        const score = terms.reduce((s, t) => s + (hay.includes(t) ? 1 : 0) + (n.title.toLowerCase().includes(t) ? 2 : 0), 0)
        return { n, score }
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .map((x) => x.n)
  },
  folders(): string[] {
    const set = new Set(getDb().select().from(schema.noteFolders).all().map((f) => f.name))
    for (const n of notes.list()) if (n.folder) set.add(n.folder)
    return [...set].sort()
  },
  addFolder(name: string): void {
    getDb().insert(schema.noteFolders).values({ name }).onConflictDoNothing().run()
    changed()
  },
  deleteFolder(name: string): void {
    getDb().delete(schema.noteFolders).where(eq(schema.noteFolders.name, name)).run()
    getDb().update(schema.notes).set({ folder: '' }).where(eq(schema.notes.folder, name)).run()
    changed()
  },
  renameFolder(from: string, to: string): void {
    getDb().delete(schema.noteFolders).where(eq(schema.noteFolders.name, from)).run()
    notes.addFolder(to)
    getDb().update(schema.notes).set({ folder: to }).where(eq(schema.notes.folder, from)).run()
    changed()
  }
}
