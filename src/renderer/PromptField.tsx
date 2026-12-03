import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { Provider, SlashCommand } from '../shared/types'
import { api, cmdKey } from './format'

interface Props {
  value: string
  onChange: (v: string) => void
  /** Folder whose own .claude commands are suggested too. */
  folder?: string
  provider?: Provider
  rows?: number
  placeholder?: string
  /** ⌘↩ (Ctrl+↩ on Linux) */
  onSubmit?: () => void
}

// A slash command being typed: "/" plus a name at the very start, caret still inside it.
const TYPING = /^\/([\w:.-]*)$/

/** Multi-line prompt with slash-command autocomplete: type "/" at the start for suggestions. */
export function PromptField({ value, onChange, folder, provider = 'claude', rows = 9, placeholder, onSubmit }: Props) {
  const ref = useRef<HTMLTextAreaElement>(null)
  const [commands, setCommands] = useState<SlashCommand[]>([])
  const [caret, setCaret] = useState(0)
  const [hi, setHi] = useState(0)
  const [dismissed, setDismissed] = useState(false)
  const [focused, setFocused] = useState(false)

  // Load suggestions for this folder (also picks up commands added since). Debounced while the folder is typed.
  useEffect(() => {
    if (provider !== 'claude') return
    let live = true
    const t = setTimeout(() => void api.slashCommands(folder).then((c) => live && setCommands(c)), 150)
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [folder, provider])

  const typed = TYPING.exec(value.slice(0, caret))?.[1]
  const q = typed?.toLowerCase() ?? ''
  const matches =
    typed === undefined
      ? []
      : [...commands.filter((c) => c.name.startsWith(q)), ...commands.filter((c) => !c.name.startsWith(q) && c.name.includes(q))].slice(0, 8)
  const open = provider === 'claude' && focused && !dismissed && matches.length > 0 && !(matches.length === 1 && matches[0].name === q)
  const cur = Math.min(hi, matches.length - 1)

  const accept = (c: SlashCommand) => {
    const rest = value.slice(caret).replace(/^[\w:.-]*/, '').replace(/^ /, '')
    const next = `/${c.name} ${rest}`
    onChange(next)
    const at = c.name.length + 2
    requestAnimationFrame(() => ref.current?.setSelectionRange(at, at))
    setCaret(at)
  }

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && cmdKey(e)) {
      e.preventDefault()
      return onSubmit?.()
    }
    if (!open) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      setHi((cur + (e.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length)
    } else if (e.key === 'Tab' || e.key === 'Enter') {
      e.preventDefault()
      accept(matches[cur])
    } else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation() // close the list, not the dialog
      setDismissed(true)
    }
  }

  return (
    <div className="combo">
      <textarea
        ref={ref}
        className="mono"
        rows={rows}
        value={value}
        placeholder={placeholder}
        spellCheck={false}
        role="combobox"
        aria-expanded={open}
        aria-autocomplete="list"
        onChange={(e) => {
          onChange(e.target.value)
          setFocused(true) // typing means focus, even if the focus event was missed
          setCaret(e.target.selectionStart)
          setHi(0)
          setDismissed(false)
        }}
        onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onKeyDown={onKey}
      />
      {open && (
        <ul className="combo-list" role="listbox">
          {matches.map((c, i) => (
            <li
              key={c.name}
              role="option"
              aria-selected={i === cur}
              className={i === cur ? 'hi' : ''}
              onMouseDown={(e) => {
                e.preventDefault() // keep focus in the field
                accept(c)
              }}
            >
              <span className="mono">/{c.name}</span>
              <span className="combo-desc">{c.description}</span>
              {c.source !== 'built-in' && <span className="combo-tag">{c.source}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
