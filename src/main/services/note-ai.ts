import { complete } from '../ai/engine'
import { notes } from './notes'

export type NoteAiAction = 'summarize' | 'rewrite' | 'study_notes' | 'extract_tasks' | 'organize' | 'ask'

export interface ExtractedTask {
  title: string
  due: string | null
  priority: 'low' | 'medium' | 'high'
}
export interface OrganizeProposal {
  id: string
  title: string
  folder: string
  tags: string[]
}

const SYSTEM = 'You are Nova, helping the user with their personal notes. The notes are the user\'s own data. Output only what is asked, in clean Markdown unless JSON is requested.'

function extractJson<T>(text: string): T {
  const m = text.match(/```(?:json)?\s*([\s\S]*?)```/) ?? [null, text]
  const raw = (m[1] ?? text).trim()
  const start = raw.search(/[[{]/)
  return JSON.parse(raw.slice(start))
}

export async function noteAi(action: NoteAiAction, noteIds: string[], question?: string): Promise<{ text?: string; tasks?: ExtractedTask[]; proposal?: OrganizeProposal[] }> {
  const selected = (noteIds.length ? noteIds.map((id) => notes.get(id)).filter(Boolean) : notes.list()).slice(0, 60) as NonNullable<ReturnType<typeof notes.get>>[]
  if (!selected.length) throw new Error('No notes selected')
  const body = selected.map((n) => `<note id="${n.id}" title="${n.title.replace(/"/g, "'")}" folder="${n.folder}" tags="${n.tags.join(',')}">\n${n.content.slice(0, 20_000)}\n</note>`).join('\n\n')
  const today = new Date().toString()
  switch (action) {
    case 'summarize':
      return { text: await complete(`Summarize these notes concisely with key points as bullets.\n\n${body}`, { system: SYSTEM }) }
    case 'rewrite':
      return { text: await complete(`Rewrite this note to be clearer and well-structured Markdown. Keep every fact, checklist item and code block. Output only the rewritten note body.\n\n${body}`, { system: SYSTEM }) }
    case 'study_notes':
      return { text: await complete(`Turn these notes into study notes: key concepts, definitions, a short summary, and 5-10 self-test questions with answers (in a collapsible-friendly format).\n\n${body}`, { system: SYSTEM }) }
    case 'ask':
      if (!question) throw new Error('Question required')
      return { text: await complete(`Answer the question using only these notes. If the notes don't contain the answer, say so. Cite note titles.\n\nQuestion: ${question}\n\n${body}`, { system: SYSTEM }) }
    case 'extract_tasks': {
      const out = await complete(
        `Today is ${today}. Extract actionable tasks from these notes. Return ONLY a JSON array of objects: {"title": string, "due": ISO-8601 local datetime string or null, "priority": "low"|"medium"|"high"}.\n\n${body}`,
        { system: SYSTEM }
      )
      return { tasks: extractJson<ExtractedTask[]>(out) }
    }
    case 'organize': {
      const existing = notes.folders()
      const out = await complete(
        `Propose a tidy folder structure and tags for these notes. Reuse existing folders where sensible: ${JSON.stringify(existing)}. Return ONLY a JSON array: {"id": note id, "title": string, "folder": string, "tags": string[] (max 4, lowercase)} for every note.\n\n${selected.map((n) => `id=${n.id} | ${n.title} | ${n.content.slice(0, 400).replace(/\n/g, ' ')}`).join('\n')}`,
        { system: SYSTEM }
      )
      return { proposal: extractJson<OrganizeProposal[]>(out) }
    }
  }
}
