import * as React from 'react'
import { Button, IconChevronDownOutlineRegular, IconChevronRightOutlineRegular, Tag } from '@deepseek-ai/dsh-client-ui-primitives'
import type { Release } from '../src/contracts'
import type { PanelContext } from './panel'
import { usePages } from './data'
import { Copy, Dropdown, Link, Markdown, More, Search, timeText, useT } from './ui'

function channel(item: Release) {
  return item.draft ? 'draft' : item.prerelease ? 'prerelease' : 'stable'
}

function fileSize(bytes: number, locale: string) {
  const i = Math.min(4, Math.floor(Math.log2(Math.max(1, bytes)) / 10))
  return (bytes / 1024 ** i).toLocaleString(locale, { maximumFractionDigits: 1 }) + ' ' + ['B', 'KiB', 'MiB', 'GiB', 'TiB'][i]
}

function ReleaseNotes({ item, locale }: { item: Release; locale: string }) {
  const t = useT()
  return <section className="bgh-release-notes" aria-label={t('releaseNotes')}>
    <div className="bgh-actions">
      <Link href={item.url}>{t('viewWeb')}</Link>
      <Copy label={t('copyLink')} text={item.url} compact />
      {item.tag && <Copy label={t('copyTag')} text={item.tag} />}
    </div>
    {item.body ? <Markdown text={item.body} /> : <p className="bgh-secondary">{t('noReleaseNotes')}</p>}
    {item.truncated && <p className="bgh-secondary">{t('cut')}</p>}
    {item.assetCount > 0 && <>
      <h2>{t('assets')} · {item.assetCount}</h2>
      {item.assets.map(asset => <div key={asset.name} className="bgh-inline bgh-asset">
        <Link href={asset.url}><bdi>{asset.name}</bdi></Link>
        <span className="bgh-quiet">{fileSize(asset.size, locale)}</span>
      </div>)}
      {item.assetCount > item.assets.length && <Link href={item.url}>{t('otherAssets')}</Link>}
    </>}
  </section>
}

export function ReleaseList({ ctx, repo }: { ctx: PanelContext; repo: string }) {
  const t = useT()
  const page = usePages<'releases'>(ctx.login, { op: 'releases', repo }, ctx.revision)
  const [query, search] = React.useState('')
  const [filter, select] = React.useState<'all' | ReturnType<typeof channel>>('all')
  const [expanded, expand] = React.useState<number>()
  const needle = query.trim().toLowerCase()
  const visible = page.items.filter(item => (filter === 'all' || filter === channel(item))
    && (item.name.toLowerCase().includes(needle) || item.tag.toLowerCase().includes(needle)))
  return <>
    <div className="bgh-release-search">
      <Search value={query} label={t('releaseSearch')} change={search} submit={() => expand(visible[0]?.id)} />
      <Dropdown<typeof filter> value={filter} label={t('status')} select={select}
        items={(['all', 'stable', 'prerelease', 'draft'] as const).map(id => ({ id, label: t(id) }))} />
    </div>
    <ul className="bgh-list" aria-label={t('releases')} aria-busy={page.loading}>
      {visible.map(item => {
        const open = item.id === expanded
        const Chevron = open ? IconChevronDownOutlineRegular : IconChevronRightOutlineRegular
        const status = channel(item)
        return <li key={item.id}>
          <Button className="bgh-row" aria-expanded={open} onClick={() => expand(open ? undefined : item.id)}>
            <span className="bgh-glyph"><Chevron size={16} /></span>
            <span className="bgh-row-text">
              <strong dir="auto">{item.name || item.tag || t(status)}</strong>
              <span>{[item.name && item.tag !== item.name && item.tag, item.author && '@' + item.author,
                item.assetCount && t('assets') + ' ' + item.assetCount].filter(Boolean).join(' · ')}</span>
            </span>
            <Tag tone="neutral">{t(status)}</Tag>
            <time dateTime={item.date}>{timeText(item.date, ctx.locale)}</time>
          </Button>
          {open && <ReleaseNotes item={item} locale={ctx.locale} />}
        </li>
      })}
    </ul>
    {!visible.length && !page.loading && !page.error && <div className="bgh-empty">
      <p>{t(page.items.length ? 'noResults' : 'noReleases')}</p>
      {!!page.items.length && <Button size="sm" variant="outline" onClick={() => { search(''); select('all') }}>{t('reset')}</Button>}
    </div>}
    <More page={page} refresh={ctx.refresh} main={!page.items.length} />
  </>
}
