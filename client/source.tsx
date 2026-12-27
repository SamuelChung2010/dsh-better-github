import * as React from 'react'
import { Button, IconBranchOutlineRegular, IconChevronDownOutlineRegular, IconFolderCloseRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ReadResults, SourceEntry, SourceFile } from '../src/contracts'
import type { PanelContext } from './panel'
import { usePages, useRead } from './data'
import { Copy, Dropdown, Link, Loading, Notice, Search, timeText, useT } from './ui'
import { IllustratedMarkdown, type Location } from './pictures'

interface Props { repo: string; ctx: PanelContext }
type Head = NonNullable<ReadResults['source']['head']>

function bytes(n: number) {
  return n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(1) + ' MB'
}

function pathOf(parts: SourceEntry[]) {
  return parts.map(entry => encodeURIComponent(entry.name)).join('/')
}

export function SourceBrowser({ repo, ctx }: Props) {
  const t = useT()
  const [branch, select] = React.useState<string | null>(null)
  const source = useRead<'source'>(ctx.login, { op: 'source', repo, branch }, ctx.revision)
  const branches = usePages<'branches'>(ctx.login, source.value?.head || branch ? { op: 'branches', repo } : null, ctx.revision)
  const selected = source.value?.branch ?? branch
  const options = Array.from(new Set([...(selected ? [selected] : []), ...branches.items.map(b => b.name)]))
  const remote = 'https://' + ctx.status.host + '/' + repo
  return <section className="bgh-source">
    {source.value?.description && <p className="bgh-secondary" dir="auto">{source.value.description}</p>}
    <div className="bgh-inline">
      <div className="bgh-actions">
        <Dropdown label={t('sourceBranch')} value={selected ?? ''} disabled={!branches.items.length}
          items={options.map(id => ({ id, label: id }))} select={select}
          trigger={<><IconBranchOutlineRegular size={15} /><bdi>{selected ?? t('defaultRef')}</bdi><IconChevronDownOutlineRegular size={12} /></>} />
        {branches.more && <Button size="sm" onClick={branches.load}>{t('moreBranches')}</Button>}
        {branch && <Button size="sm" onClick={() => select(null)}>{t('defaultRef')}</Button>}
      </div>
      <Copy label={t('copyClone')} text={remote + '.git'} />
    </div>
    {branches.error && <Notice error={branches.error} retry={branches.retry} />}
    {source.error ? <Notice error={source.error} retry={source.retry} /> : !source.value ? <Loading /> :
      source.value.head ? <Checkout key={source.value.head.sha} repo={repo} ctx={ctx} remote={remote} head={source.value.head} />
        : <p className="bgh-message">{t('emptySource')}</p>}
  </section>
}

function Checkout({ repo, ctx, head, remote }: Props & { head: Head; remote: string }) {
  const t = useT()
  const [parts, visit] = React.useState<SourceEntry[]>([])
  const last = parts.at(-1)
  const location = { repo, login: ctx.login, sha: head.sha, path: parts.map(p => p.name).join('/') }
  const file = last && last.kind !== 'folder' ? last : undefined
  const base = remote + '/blob/' + head.sha + '/'
  const parent = () => visit(parts.slice(0, -1))
  return <>
    {last && <nav className="bgh-path" aria-label={t('filePath')}>
      <Button size="sm" onClick={() => visit([])}>{repo.split('/')[1]}</Button>
      {parts.map((entry, i) => <React.Fragment key={i}>
        <span>/</span>{i === parts.length - 1 ? <strong><bdi>{entry.name}</bdi></strong>
          : <Button size="sm" onClick={() => visit(parts.slice(0, i + 1))}><bdi>{entry.name}</bdi></Button>}
      </React.Fragment>)}
      <Copy compact label={t('copyPath')} text={location.path} />
    </nav>}
    {file ? <>
      <div className="bgh-inline"><Button size="sm" onClick={parent}>← {t('parentDirectory')}</Button>
        <Link href={base + pathOf(parts)}>{t('viewWeb')}</Link></div>
      <Blob key={file.sha} location={location} revision={ctx.revision} entry={file} />
    </> : <Directory key={last?.sha ?? head.tree} repo={repo} ctx={ctx} head={head} remote={remote}
      location={location} directory={last} parent={parent} enter={entry => visit([...parts, entry])} />}
  </>
}

function Directory({ repo, ctx, directory, parent, enter, head, remote, location }: Props & {
  location: Location
  head: Head; remote: string; directory?: SourceEntry; parent(): void; enter(entry: SourceEntry): void
}) {
  const t = useT()
  const [limit, show] = React.useState(50)
  const [filter, search] = React.useState('')
  const tree = useRead<'tree'>(ctx.login, { op: 'tree', repo, sha: directory?.sha ?? head.tree }, ctx.revision)
  const readme = useRead<'readme'>(ctx.login, directory ? null : { op: 'readme', repo, sha: head.sha }, ctx.revision)
  const entries = tree.value?.entries ?? []
  const matches = entries.filter(e => e.name.toLowerCase().includes(filter.trim().toLowerCase()))
  const doc = entries.find(e => e.kind === 'file' && /^readme(?:\.(?:md|markdown|txt|mdx))?$/iu.test(e.name))
  return <>
    <section className="bgh-source-box">
      {!directory && <div className="bgh-source-title">
        {head.author && <strong>@{head.author}</strong>}
        <bdi title={head.title}>{head.title}</bdi>
        <Link href={remote + '/commit/' + head.sha}>{head.sha.slice(0, 7)}</Link>
        {head.date && <time dateTime={head.date}>{timeText(head.date, ctx.locale)}</time>}
      </div>}
      {directory && <Button className="bgh-file" onClick={parent} aria-label={t('parentDirectory')}>..</Button>}
      {entries.length > 15 && <Search value={filter} label={t('filterFiles')} change={s => { search(s); show(50) }} />}
      {tree.error ? <Notice error={tree.error} retry={tree.retry} /> : !tree.value ? <Loading /> : <>
        {matches.slice(0, limit).map(entry => <Button key={entry.name} className="bgh-file" onClick={() => enter(entry)}>
          {entry.kind === 'folder' ? <IconFolderCloseRegular size={16} /> :
            <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeLinejoin="round" aria-hidden="true">
              <path d="M3 1.5h6L13 5.5v9H3z M9 1.5v4h4" />
            </svg>}
          <bdi>{entry.name}</bdi>
          <span>{entry.kind === 'submodule' || entry.kind === 'symlink' ? t(entry.kind) :
            entry.size == null ? '' : bytes(entry.size)}</span>
        </Button>)}
        {!matches.length && <p className="bgh-message">{t('noResults')}</p>}
        {matches.length > limit && <div className="bgh-more"><Button onClick={() => show(limit + 50)}>{t('more')}</Button></div>}
        {tree.value.truncated && <p className="bgh-message">{t('partialDiff')}</p>}
      </>}
    </section>
    {readme.error ? <Notice error={readme.error} retry={readme.retry} /> :
      readme.value ? <Document file={readme.value} name={readme.value.name ?? 'README'}
        location={{ ...location, path: readme.value.path ?? readme.value.name ?? 'README' }} /> :
      (directory || readme.value === null) && doc ? <Blob revision={ctx.revision} entry={doc}
        location={{ ...location, path: [location.path, doc.name].filter(Boolean).join('/') }} /> : null}
  </>
}

function Blob({ location, revision, entry }: { location: Location; revision: number; entry: SourceEntry }) {
  const t = useT()
  const available = entry.kind === 'file' && (entry.size ?? 0) <= 1048576
  const data = useRead<'blob'>(location.login, available ? { op: 'blob', repo: location.repo, sha: entry.sha } : null, revision)
  if (!available) return <p className="bgh-message">{t('noFilePreview')}</p>
  if (data.error) return <Notice error={data.error} retry={data.retry} />
  return data.value ? <Document file={data.value} name={entry.name} location={location} /> : <Loading />
}

function Document({ file, name, location }: { file: SourceFile; name: string; location: Location }) {
  const t = useT()
  const markdown = /(?:\.(?:md|mdx|markdown)|^README)$/iu.test(name)
  const [raw, toggle] = React.useState(false)
  return <article className="bgh-source-box">
    <div className="bgh-source-title">
      <strong><bdi>{name}</bdi></strong>
      <div className="bgh-actions">
        {markdown && file.content && <Button size="sm" onClick={() => toggle(!raw)}>{t(raw ? 'preview' : 'rawSource')}</Button>}
        {file.content && <Copy compact label={t('copy')} text={file.content} />}
      </div>
    </div>
    {file.truncated && <p className="bgh-secondary">{t('cut')}</p>}
    {file.content === null ? <p className="bgh-message">{t('noFilePreview')}</p> :
      !file.content ? <p className="bgh-message">{t('emptyFile')}</p> :
      markdown && !raw ? <IllustratedMarkdown text={file.content} location={location} />
        : <pre className="bgh-source-text"><code>{file.content}</code></pre>}
  </article>
}
