import * as React from 'react'
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import { useRead } from './data'
import { githubImage, mediaParts, type Picture } from './media'
import { Link, Markdown, useT } from './ui'

export interface Location { login: string; repo: string; sha: string; path: string }

export function IllustratedMarkdown({ text, location }: { text: string; location: Location }) {
  const parts = React.useMemo(() => mediaParts(text, location.path), [text, location.path])
  let automatic = 0
  return <Markdown text={parts.map((part, i) => typeof part === 'string' ? part :
    <Preview key={JSON.stringify([i, location, part])} image={part} location={location}
      lazy={part.url ? githubImage(part.url) : !!part.path && ++automatic <= 6} />)} />
}

function Preview({ image, location, lazy }: { image: Picture; location: Location; lazy: boolean }) {
  const t = useT()
  const node = React.useRef<HTMLSpanElement>(null)
  const [active, load] = React.useState(false)
  const [zoom, enlarge] = React.useState(false)
  const [failed, fail] = React.useState(false)
  const { repo, sha, login } = location
  const { url, path, link } = image
  const label = image.alt.trim() || path?.split('/').at(-1) || url?.hostname || t('preview')
  React.useEffect(() => {
    if (!lazy || active || !node.current) return
    if (typeof IntersectionObserver === 'undefined') { load(true); return }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) load(true)
    }, { rootMargin: '180px' })
    observer.observe(node.current)
    return () => observer.disconnect()
  }, [lazy, active])
  const read = useRead<'image'>(login, active && path ? { op: 'image', repo, sha, path } : null)
  const src = read.value ? 'data:' + read.value.mime + ';base64,' + read.value.data : active && url?.href
  const problem = failed || read.error || read.value === null
  const retry = () => {
    fail(false)
    if (path) read.retry()
  }
  return <span className="bgh-picture" ref={node}>
    {!active && !lazy ? <Button size="sm" onClick={() => load(true)}>
      {url ? t('loadExternal') + ' · ' + url.host : t('loadImage')} · <bdi>{label}</bdi>
    </Button> : problem ? <>
      <span>{t('imageFailed')} · <bdi>{label}</bdi></span>
      {read.value !== null && <Button size="sm" onClick={retry}>{t('retry')}</Button>}
    </> : !src ? <span>{t('loading')} <bdi>{label}</bdi></span> : <>
      <button type="button" className="bgh-zoom" aria-label={t('enlarge') + ' · ' + label} onClick={() => enlarge(true)}>
        <img alt={label} src={src} referrerPolicy="no-referrer" decoding="async" onError={() => fail(true)} />
      </button>
      {zoom && <Modal open title={label} onClose={() => enlarge(false)} closeLabel={t('close')}
        className="bgh-dialog bgh-lightbox" contentClassName="bgh-scroll">
        <img alt={label} src={src} referrerPolicy="no-referrer" />
      </Modal>}
    </>}
    {link && <Link href={link} label={t('imageLink') + ' · ' + label}>↗</Link>}
  </span>
}
