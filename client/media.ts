export interface Picture {
  alt: string
  path?: string
  url?: URL
  link?: string
}

const githubImageHosts = new Set([
  'raw.githubusercontent.com', 'user-images.githubusercontent.com', 'private-user-images.githubusercontent.com',
  'avatars.githubusercontent.com', 'camo.githubusercontent.com',
])

// GitHub's attachment URLs identify the media by UUID, without an extension.
export function githubImage(url: URL) {
  if (url.protocol !== 'https:' || url.port || url.username || url.password) return false
  return githubImageHosts.has(url.hostname) || (url.hostname === 'github.com'
    && /^\/user-attachments\/assets\/[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/iu.test(url.pathname))
}

function external(raw: string) {
  if (!/^https:\/\/[^\s\\]+$/iu.test(raw) || raw.includes('[REDACTED]')) return
  try {
    const url = new URL(raw)
    if (!url.username && !url.password) return url
  } catch { /* Malformed links stay inert. */ }
}

function picture(raw: string, alt: string, file: string): Picture | undefined {
  if (!raw || raw.length > 2048 || raw.includes('[REDACTED]')) return
  const url = external(raw)
  if (url) return { url, alt }
  if (raw.startsWith('//') || raw.startsWith('?') || raw.startsWith('#')) return
  const parts = raw.startsWith('/') ? [] : file.split('/').slice(0, -1)
  for (const segment of raw.split(/[?#]/u)[0]!.split('/')) {
    let name
    try { name = decodeURIComponent(segment) } catch { return }
    if (/[\p{Cc}\p{Cf}\p{Cs}\\/:]/u.test(name)) return
    if (!name || name === '.') continue
    if (name === '..') {
      if (!parts.pop()) return
    } else parts.push(name)
  }
  const path = parts.join('/')
  if (path && path.length <= 2048) return { path, alt }
}

// Recognize common image forms only. Discard all HTML attributes except the literal src and alt.
function htmlImage(tag: string, file: string) {
  const attrs = new Map<string, string>()
  for (const m of tag.matchAll(/\s+([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+))/gu)) {
    attrs.set(m[1]!.toLowerCase(), m[2] ?? m[3] ?? m[4]!)
  }
  return picture((attrs.get('src') ?? '').replaceAll('&amp;', '&'), attrs.get('alt') ?? '', file)
}

export function mediaParts(source: string, file: string): (string | Picture)[] {
  const refs = new Map<string, string>()
  for (const m of source.matchAll(/^ {0,3}\[([^\]\r\n]+)\]:[ \t]+<?([^\s<>]+)>?/gmu)) refs.set(m[1]!.toLowerCase(), m[2]!)
  const parts: (string | Picture)[] = []
  let start = 0, fence = '', images = 0
  // Code is left in the original text for the host's syntax highlighting and copy action.
  const tokens = /^ {0,3}(\x60{3,}|~{3,})([^\n]*)|^ {4,}[^\n]*|^\t[^\n]*|(\x60+)[^\n]*?\3(?!\x60)|<!--[\s\S]*?-->|<img\s[^<>]{1,4096}>|!\[([^\]\n]*)\](?:\(\s*(?:<([^>\n]+)>|((?:[^\s()]|\([^()\s]*\))+))(?:\s+["'][^"'\n]*["'])?\s*\)|\[([^\]\n]*)\])?/gimu
  for (const m of source.matchAll(tokens)) {
    if (m[1]) {
      if (!fence) fence = m[1]
      else if (m[1].startsWith(fence) && !m[2]!.trim()) fence = ''
      continue
    }
    if (fence || source[m.index - 1] === '\\') continue
    const image = m[4] !== undefined
      ? picture(m[5] ?? m[6] ?? refs.get((m[7] || m[4]).toLowerCase()) ?? '', m[4], file)
      : /^<img/iu.test(m[0]) ? htmlImage(m[0], file) : undefined
    if (!image) continue
    let from = m.index, end = from + m[0].length
    if (source[from - 1] === '[' && source[end] === ']') {
      const link = /^\]\(([^\s()]+)\)/u.exec(source.slice(end, end + 2052))
      if (link) {
        image.link = external(link[1]!)?.href
        from--
        end += link[0].length
      }
    }
    if (from < start) continue
    const before = source.slice(start, from)
    if (before.trim()) parts.push(before)
    parts.push(image)
    start = end
    if (++images === 48) break
  }
  if (source.slice(start).trim()) parts.push(source.slice(start))
  return parts
}
