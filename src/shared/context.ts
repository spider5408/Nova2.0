/**
 * Per-turn context (date/time, working directory, relevant memories) is sent as a tagged text
 * block inside the user message that starts a run, not in the system prompt. The system prompt
 * must stay byte-identical for the whole conversation: thinking blocks are bound to the exact
 * prefix they were created with, and a changing system prompt invalidates them on the next turn.
 */
export const CONTEXT_OPEN = '<nova_context>'

export function wrapContext(text: string): string {
  return `${CONTEXT_OPEN}\n${text}\n</nova_context>`
}

export function isContextBlock(b: { type: string; text?: string }): boolean {
  return b.type === 'text' && typeof b.text === 'string' && b.text.startsWith(CONTEXT_OPEN)
}
