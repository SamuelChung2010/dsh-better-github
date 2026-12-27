import * as React from 'react'
import icon from '../icon.svg'
import {
  Button, Input, Menu, Modal, MarkdownText, Tooltip, writeClipboard,
  IconCheckOutlineRegular, IconChevronDownOutlineRegular, IconCloseOutlineRegular,
  IconCopyOutlineRegular, IconSearchOutlineRegular, IconWarningOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { Key, Translate } from './locales'

export const Language = React.createContext<Translate>(key => key)
export const useT = () => React.useContext(Language)

export function Notice({ error, retry }: { error: Key; retry?(): void }) {
  const t = useT()
  return <div role="alert" className="bgh-notice">
    <IconWarningOutlineRegular size={16} />
    <span>{t(error)}</span>
    {retry && <Button size="sm" variant="outline" onClick={retry}>{t('retry')}</Button>}
  </div>
}

export function GitHubIcon({ size = 16 }: { size?: number }) {
  // Share the plugin manager artwork while following the host's theme and active color.
  return <span aria-hidden="true" style={{
    display: 'inline-block', width: size, height: size,
    backgroundColor: 'currentColor', mask: `url(${JSON.stringify(icon)}) center / contain no-repeat`,
  }} />
}

export function Loading({ main = false }: { main?: boolean }) {
  return <div role="status" className={'bgh-message bgh-loading' + (main ? ' bgh-loading-main' : '')}>
    <span aria-hidden="true" className="bgh-peek"><GitHubIcon size={main ? 32 : 22} /></span>
    {useT()('loading')}
  </div>
}

export function retryRead(error: Key, retry: () => void, refresh?: () => void) {
  return refresh && (error === 'account-changed' || error === 'not-connected') ? refresh : retry
}

export function More({ page, refresh, main }: { main?: boolean; refresh?(): void; page: { more: boolean; load(): void; loading: boolean; error?: Key; retry(): void; incomplete?: boolean } }) {
  const t = useT()
  if (page.error) return <Notice error={page.error} retry={retryRead(page.error, page.retry, refresh)} />
  if (page.loading) return <Loading main={main} />
  return <>
    {page.incomplete && <div role="status" className="bgh-message">{t('incomplete')}</div>}
    {page.more && <div className="bgh-more"><Button size="sm" variant="outline" onClick={page.load}>{t('more')}</Button></div>}
  </>
}

// DSH's own issue symbol from ui-schedule/RecommendationArtwork.
export function IssueGlyph({ size }: { size: number }) {
  return <svg viewBox="0 0 20 20" width={size} height={size} aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.25">
    <circle cx="10" cy="10" r="7" /><circle cx="10" cy="10" r="1.75" fill="currentColor" stroke="none" />
  </svg>
}

export function IconButton({ label, onClick, children, disabled }: {
  label: string; onClick(): void; children: React.ReactNode; disabled?: boolean
}) {
  return <Tooltip portal side="bottom" delayMs={450} label={label}>
    <Button size="sm" className="bgh-icon" onClick={onClick} aria-label={label} disabled={disabled}>{children}</Button>
  </Tooltip>
}

export function Copy({ text, label, compact, context }: { text: string; label: string; compact?: boolean; context?: string }) {
  const t = useT()
  const [done, setDone] = React.useState<boolean>()
  React.useEffect(() => {
    if (done === undefined) return
    const timer = setTimeout(() => setDone(undefined), 2000)
    return () => clearTimeout(timer)
  }, [done])
  const click = () => { void writeClipboard(text).then(setDone, () => setDone(false)) }
  const message = done === undefined ? label : t(done ? 'copied' : 'copyFailed')
  if (compact) return <IconButton label={message} onClick={click}>
    {done ? <IconCheckOutlineRegular size={15} /> : <IconCopyOutlineRegular size={15} />}
  </IconButton>
  return <Button variant="outline" size="sm" onClick={click} aria-label={context ? message + ' · ' + context : message}>
    <span role="status">{message}</span>
  </Button>
}

export function Search({ value, label, change, submit, cancel, focus = false, onDown, inputRef }: {
  value: string; label: string; change(value: string): void; submit?(): void; cancel?(): void; focus?: boolean
  onDown?(): void; inputRef?: React.RefObject<HTMLInputElement | null>
}) {
  const t = useT()
  const local = React.useRef<HTMLInputElement>(null)
  const input = inputRef ?? local
  return <div className="bgh-search">
    <Input type="search" ref={input} icon={<IconSearchOutlineRegular size={14} />} aria-label={label}
      placeholder={label} value={value} onBlur={cancel} maxLength={200} data-modal-autofocus={focus || undefined}
      onChange={event => change(event.currentTarget.value)}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing) return
        if (event.key === 'ArrowDown' && onDown) { event.preventDefault(); onDown() }
        if (event.key === 'Enter' && submit) { event.preventDefault(); if (!event.repeat) submit() }
        if (event.key === 'Escape' && value) { event.stopPropagation(); event.preventDefault(); change('') }
      }} />
    {value && <IconButton label={t('clear')} onClick={() => { change(''); input.current?.focus() }}>
      <IconCloseOutlineRegular size={14} />
    </IconButton>}
  </div>
}

export interface Choice<V extends string> {
  id: V
  label: string
  disabled?: boolean
  danger?: boolean
  icon?: React.ReactNode
}

export function Dropdown<V extends string>({ label, value, items, select, trigger, className, disabled, page }: {
  label: string; value?: V; items: readonly Choice<V>[]; select(id: V): void
  trigger?: React.ReactNode; className?: string; disabled?: boolean
  page?: { more: boolean; loading: boolean; load(): void }
}) {
  const t = useT()
  const [open, setOpen] = React.useState(false)
  const nearEnd = React.useRef<HTMLSpanElement>(null)
  React.useEffect(() => {
    if (!open || !page?.more || !nearEnd.current || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return
      observer.disconnect()
      page.load()
    })
    observer.observe(nearEnd.current)
    return () => observer.disconnect()
  }, [open, page])
  const current = items.find(item => item.id === value)?.label
  // Observe a real row inside the host's scrollable menu, including keyboard navigation.
  const rows = open && page?.more ? items.map((item, i) => i === Math.max(0, items.length - 3)
    ? { ...item, label: <span ref={nearEnd}>{item.label}</span> } : item) : items
  return <Menu open={open} onClose={() => setOpen(false)} items={rows} selectedId={value} portal autoFocus align="end"
    maxVisibleRows={page ? 10 : undefined}
    onSelect={id => { setOpen(false); select(id as V) }}
    anchor={<Button size="sm" className={className ?? 'bgh-dropdown'} disabled={disabled}
      aria-label={current ? label + ' · ' + current : label}
      aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
      {trigger ?? <>{current ?? label}<IconChevronDownOutlineRegular size={12} /></>}
    </Button>}>
    {page?.loading && <div className="bgh-message" role="status">{t('loading')}</div>}
  </Menu>
}

export function Dialog({ title, close, children, footer, warning, small }: {
  title: string; close(): void; children: React.ReactNode; footer?: React.ReactNode; warning?: boolean; small?: boolean
}) {
  const t = useT()
  return <Modal open title={title} closeLabel={t('close')} onClose={close} tone={warning ? 'warning' : undefined}
    className={small ? 'bgh-dialog bgh-small' : 'bgh-dialog'} contentClassName="bgh-scroll" footer={footer}>
    <div className="bgh-form">{children}</div>
  </Modal>
}

export function Link({ href, children, label }: { href: string; children: React.ReactNode; label?: string }) {
  return <a className="bgh-link" href={href} target="_blank" rel="noopener noreferrer" aria-label={label}>{children}</a>
}

/** No remote images or custom protocol navigation from external discussions. */
function restrictNavigation(event: React.SyntheticEvent) {
  const anchor = event.target instanceof Element ? event.target.closest('a') : null
  if (!anchor) return
  const raw = anchor.getAttribute('href') ?? ''
  if (/^https?:\/\/[^\s\\]+$/iu.test(raw)) {
    try {
      const url = new URL(raw)
      if (!url.username && !url.password && !raw.includes('[REDACTED]')) return
    } catch { /* Treat malformed links like other unsupported protocols. */ }
  }
  event.preventDefault()
  event.stopPropagation()
}

// DSH renders absolute Markdown images without prompting. Turn them into links.
// Keep complete top-level code fences containing that syntax separate so that
// copy-code preserves the source even inside a discussion with remote images.
function safeBlocks(source: string): string[] {
  if (!source.includes('![')) return [source]
  const lines = source.split(/\r\n?|\n/u)
  const blocks: string[] = []
  let start = 0, opening = -1, marker = ''
  const prose = (end: number) => {
    if (end > start) blocks.push(lines.slice(start, end).join('\n').replace(/(?<!!)!+\[/gu, '['))
  }
  for (let i = 0; i < lines.length; i++) {
    const fence = /^ {0,3}(`{3,}|~{3,})(.*)$/u.exec(lines[i]!)
    if (!fence) continue
    if (!marker) {
      if (fence[1]![0] === '`' && fence[2]!.includes('`')) continue
      marker = fence[1]!
      opening = i
    } else if (fence[1]!.startsWith(marker) && !fence[2]!.trim()) {
      const code = lines.slice(opening, i + 1).join('\n')
      if (code.includes('![')) {
        prose(opening)
        blocks.push(code)
        start = i + 1
      }
      marker = ''
    }
  }
  prose(lines.length)
  return blocks
}

export function Markdown({ text }: { text: string | (string | React.ReactElement)[] }) {
  const t = useT()
  const labels = {
    code: {
      copyLabel: t('copy'), copiedLabel: t('copied'),
      toolbarLabels: { codeLabel: t('code'), wrapLabel: t('wrap'), unwrapLabel: t('unwrap') },
    },
    footnotes: t('footnotes'),
  }
  return <div className="bgh-markdown" onClickCapture={restrictNavigation}
    onAuxClickCapture={restrictNavigation} onContextMenuCapture={restrictNavigation} onDragStartCapture={restrictNavigation}>
    {(typeof text === 'string' ? [text] : text).map((part, index) => typeof part === 'string'
      ? safeBlocks(part).map((block, i) => <MarkdownText key={index + '-' + i} omitHtml labels={labels} text={block} />)
      : part)}
  </div>
}

export function timeText(value: string, locale: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const diff = Date.now() - date.getTime()
  if (diff >= 0 && diff < 7 * 86400_000) {
    const [unit, scale] = diff < 3600_000 ? ['minute', 60_000] as const
      : diff < 86400_000 ? ['hour', 3600_000] as const : ['day', 86400_000] as const
    return new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(-Math.floor(diff / scale), unit)
  }
  return new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'short', day: 'numeric' }).format(date)
}
