import * as React from 'react'
import { IconChevronRightOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { Change } from '../src/contracts'
import { useT } from './ui'

export function Totals({ change }: { change: Pick<Change, 'additions' | 'deletions'> }) {
  return <span className="bgh-totals"><span>+{change.additions}</span> <span>−{change.deletions}</span></span>
}

/** GitHub supplies unified patches, not full old/new files. Preserve the original hunk coordinates. */
export function Patch({ file, first }: { file: Change; first: boolean }) {
  const t = useT()
  const [expanded, setExpanded] = React.useState(first)
  return <details className="bgh-diff" open={expanded} onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary><IconChevronRightOutlineRegular size={14} />
      <code>{file.previous && file.previous + ' → '}{file.path}</code><Totals change={file} />
    </summary>
    {expanded && (file.patch ? <pre tabIndex={0} aria-label={file.path}>
      {file.patch.split('\n').map((line, i) => <span key={i} data-patch={line[0]}>{line}{'\n'}</span>)}
    </pre> : <p className="bgh-message">{t('diffMissing')}</p>)}
    {file.truncated && <p className="bgh-message">{t('cut')}</p>}
  </details>
}
