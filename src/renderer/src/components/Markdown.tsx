import { memo } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { cx } from './ui'

export const Markdown = memo(function Markdown({ text, className, onToggleTask }: { text: string; className?: string; onToggleTask?: (index: number, checked: boolean) => void }) {
  let taskIdx = 0
  return (
    <div className={cx('prose-nova', className)}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noreferrer">
              {children}
            </a>
          ),
          input: (props) => {
            if (props.type !== 'checkbox') return <input {...props} />
            const idx = taskIdx++
            return (
              <input
                type="checkbox"
                checked={Boolean(props.checked)}
                disabled={!onToggleTask}
                onChange={(e) => onToggleTask?.(idx, e.target.checked)}
                className="mr-1.5 align-middle accent-[var(--accent)]"
              />
            )
          }
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  )
})

/** Toggle the n-th markdown checkbox in a document. */
export function toggleTaskInMarkdown(md: string, index: number, checked: boolean): string {
  let i = -1
  return md.replace(/^(\s*[-*+]\s+)\[( |x|X)\]/gm, (m, pre) => {
    i++
    return i === index ? `${pre}[${checked ? 'x' : ' '}]` : m
  })
}
