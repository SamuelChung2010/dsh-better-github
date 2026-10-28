/**
 * `@contraliz/dsh-github` — browser half.
 *
 * Registers three surfaces:
 *  - a GitHub button at the left of the chat composer (`conversation.input.left`),
 *  - the sign-in overlay above the composer (`conversation.input.overlay`),
 *  - a settings card on the Plugins page (`plugins.item`).
 *
 * The token never reaches this file: the panel only reads status and posts a
 * pasted token or a device-flow poll to the host routes under `/dsh-github`.
 */
window.__ModuleLoader__.load({
  id: '@contraliz/dsh-github',
  factory: (require) => {
    const React = require('react')
    const NS = 'dsh-github'
    const R = {
      status: '/dsh-github/status',
      loginGh: '/dsh-github/login/gh',
      loginPat: '/dsh-github/login/pat',
      deviceStart: '/dsh-github/login/device/start',
      devicePoll: '/dsh-github/login/device/poll',
      logout: '/dsh-github/logout',
    }

    const en = {
      title: 'GitHub',
      description: 'Sign in with GitHub to work with pull requests, commits, pushes, and repositories.',
      connect: 'Connect GitHub',
      connectedAs: 'Connected as',
      disconnected: 'Not connected',
      account: 'Account',
      host: 'Host',
      scopes: 'Scopes',
      credential: 'Credential',
      useGh: 'Use the GitHub CLI login',
      useGhHint: 'The GitHub CLI is already signed in on this machine.',
      browser: 'Sign in with a browser',
      browserHint: 'Open GitHub, enter the code below, then approve access.',
      code: 'Code',
      openGithub: 'Open GitHub',
      waiting: 'Waiting for approval…',
      pat: 'Or paste a personal access token',
      patPlaceholder: 'ghp_… or github_pat_…',
      patHint: 'Stored on this machine in the DSH credential store. Never shown to the model.',
      signIn: 'Sign in',
      signingIn: 'Signing in…',
      disconnect: 'Disconnect',
      refresh: 'Refresh',
      cancel: 'Cancel',
      close: 'Close',
      failed: 'Something went wrong',
      noGh: 'The GitHub CLI is not installed. Use a browser sign-in or a token instead.',
      noOauth: 'Browser sign-in needs an OAuth client id; set `oauthClientId` in the plugin configuration or use a token.',
      readOnly: 'This deployment is read-only.',
      composerHint: 'GitHub',
    }

    const zh = {
      title: 'GitHub',
      description: '登录 GitHub 后即可操作 Pull Request、提交、推送与仓库。',
      connect: '连接 GitHub',
      connectedAs: '已连接',
      disconnected: '未连接',
      account: '账号',
      host: '主机',
      scopes: '权限',
      credential: '凭据',
      useGh: '使用 GitHub CLI 登录',
      useGhHint: '本机的 GitHub CLI 已登录。',
      browser: '使用浏览器登录',
      browserHint: '打开 GitHub，输入下面的验证码并授权。',
      code: '验证码',
      openGithub: '打开 GitHub',
      waiting: '等待授权…',
      pat: '或粘贴个人访问令牌',
      patPlaceholder: 'ghp_… 或 github_pat_…',
      patHint: '令牌保存在本机的 DSH 凭据库中，不会展示给模型。',
      signIn: '登录',
      signingIn: '登录中…',
      disconnect: '断开连接',
      refresh: '刷新',
      cancel: '取消',
      close: '关闭',
      failed: '出错了',
      noGh: '未安装 GitHub CLI，请使用浏览器登录或令牌。',
      noOauth: '浏览器登录需要 OAuth client id：请在插件配置里设置 `oauthClientId`，或改用令牌。',
      readOnly: '当前部署为只读模式。',
      composerHint: 'GitHub',
    }

    // ── shared status store ────────────────────────────────────────────────

    const listeners = new Set()
    let openSessionId = null
    const subscribe = (fn) => {
      listeners.add(fn)
      return () => { listeners.delete(fn) }
    }
    const getOpen = () => openSessionId
    const setOpen = (sessionId, open) => {
      openSessionId = open ? sessionId : null
      for (const fn of listeners) fn()
    }
    const useOpen = () => React.useSyncExternalStore(subscribe, getOpen, () => null)

    const statusListeners = new Set()
    let cachedStatus = null
    const emitStatus = () => { for (const fn of statusListeners) fn() }
    const subscribeStatus = (fn) => { statusListeners.add(fn); return () => { statusListeners.delete(fn) } }
    const getStatus = () => cachedStatus
    const useStatus = () => React.useSyncExternalStore(subscribeStatus, getStatus, () => null)
    const setStatus = (value) => { cachedStatus = value; emitStatus() }

    async function api(path, payload) {
      const init = payload === undefined
        ? { cache: 'no-store' }
        : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) }
      let response
      try {
        response = await fetch(path, init)
      } catch (error) {
        throw new Error('could not reach the DSH host: ' + (error && error.message ? error.message : String(error)))
      }
      let data = null
      try { data = await response.json() } catch { /* not json */ }
      if (data === null) throw new Error('request failed (HTTP ' + response.status + ')')
      if (data.error) throw new Error(data.error)
      return data
    }

    async function refresh() {
      try {
        const next = await api(R.status)
        setStatus(next)
        return next
      } catch {
        return null
      }
    }

    // ── icons and styles ───────────────────────────────────────────────────

    const OCTOCAT = 'M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z'

    function Octocat(props) {
      return React.createElement('svg', { className: 'ghp-icon', viewBox: '0 0 16 16', 'aria-hidden': 'true', width: props && props.size ? props.size : 16, height: props && props.size ? props.size : 16 },
        React.createElement('path', { d: OCTOCAT, fill: 'currentColor', fillRule: 'evenodd' }))
    }

    const CSS = [
      '.ghp-trigger{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 8px;border-radius:8px;border:1px solid var(--dsw-alias-border-l1, #30363d);background:transparent;color:var(--dsw-alias-label-secondary, #8b949e);cursor:pointer;font-size:12px;line-height:1}',
      '.ghp-trigger:hover{color:var(--dsw-alias-label-primary, #c9d1d9);background:var(--dsw-alias-bg-layer-1, #161b22)}',
      '.ghp-trigger.ghp-open{color:var(--dsw-alias-label-primary, #c9d1d9);background:var(--dsw-alias-bg-layer-1, #161b22)}',
      '.ghp-dot{width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-label-tertiary, #6e7681)}',
      '.ghp-dot.ghp-on{background:var(--dsw-alias-state-success-primary, #3fb950)}',
      '.ghp-anchor{position:absolute;inset:0;z-index:40;display:flex;align-items:flex-end;justify-content:center;padding:12px;pointer-events:none}',
      '.ghp-panel{pointer-events:auto;width:min(520px,100%);max-height:70vh;overflow:auto;border-radius:12px;border:1px solid var(--dsw-alias-border-l1, #30363d);background:var(--dsw-alias-bg-layer-2, #0d1117);color:var(--dsw-alias-label-primary, #c9d1d9);box-shadow:0 12px 40px rgba(1,4,9,.5);padding:16px}',
      '.ghp-head{display:flex;align-items:center;gap:8px;margin-bottom:4px;font-size:14px;font-weight:600}',
      '.ghp-sub{font-size:12px;color:var(--dsw-alias-label-secondary, #8b949e);margin-bottom:12px}',
      '.ghp-row{display:flex;justify-content:space-between;gap:12px;font-size:12.5px;padding:4px 0;border-bottom:1px solid var(--dsw-alias-border-l1, #21262d)}',
      '.ghp-row:last-child{border-bottom:0}',
      '.ghp-key{color:var(--dsw-alias-label-secondary, #8b949e)}',
      '.ghp-val{text-align:right;word-break:break-all}',
      '.ghp-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:30px;padding:0 12px;border-radius:8px;border:1px solid var(--dsw-alias-border-l1, #30363d);background:var(--dsw-alias-bg-layer-1, #161b22);color:var(--dsw-alias-label-primary, #c9d1d9);cursor:pointer;font-size:12.5px}',
      '.ghp-btn:hover{background:var(--dsw-alias-bg-layer-3, #21262d)}',
      '.ghp-btn:disabled{opacity:.5;cursor:default}',
      '.ghp-btn.ghp-primary{background:var(--dsw-alias-button-primary-fill, #238636);border-color:transparent;color:var(--dsw-alias-label-primary-foreground, #fff)}',
      '.ghp-btn.ghp-primary:hover{background:var(--dsw-alias-button-primary-hover, #2ea043)}',
      '.ghp-actions{display:flex;gap:8px;justify-content:flex-end;margin-top:14px}',
      '.ghp-code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:22px;letter-spacing:3px;padding:10px 12px;border-radius:8px;background:var(--dsw-alias-bg-layer-1, #161b22);border:1px dashed var(--dsw-alias-border-l1, #30363d);text-align:center;margin:8px 0}',
      '.ghp-input{width:100%;box-sizing:border-box;height:32px;padding:0 10px;border-radius:8px;border:1px solid var(--dsw-alias-border-l1, #30363d);background:var(--dsw-alias-bg-layer-1, #161b22);color:var(--dsw-alias-label-primary, #c9d1d9);font-size:12.5px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace}',
      '.ghp-error{color:var(--dsw-alias-state-error-primary, #f85149);font-size:12.5px;margin-top:10px;white-space:pre-wrap}',
      '.ghp-section{margin-top:14px;padding-top:12px;border-top:1px solid var(--dsw-alias-border-l1, #21262d)}',
      '.ghp-label{font-size:12px;color:var(--dsw-alias-label-secondary, #8b949e);margin-bottom:6px}',
      '.ghp-hint{font-size:11.5px;color:var(--dsw-alias-label-tertiary, #6e7681);margin-top:6px;line-height:1.5}',
      '.ghp-link{color:var(--dsw-alias-brand-primary, #58a6ff);text-decoration:none;font-size:12.5px}',
      '.ghp-link:hover{text-decoration:underline}',
      '.ghp-card{padding:4px 2px;font-size:13px;color:var(--dsw-alias-label-primary, #c9d1d9)}',
    ].join('')

    function adoptStyles() {
      const id = NS + '/client.css'
      if (document.querySelector('style[data-plugin-css="' + id + '"]') !== null) return () => {}
      const tag = document.createElement('style')
      tag.dataset.plugin = NS
      tag.dataset.pluginCss = id
      tag.textContent = CSS
      document.head.appendChild(tag)
      return () => { tag.remove() }
    }

    // ── composer button ────────────────────────────────────────────────────

    function LeftButton(props) {
      const open = useOpen()
      const status = useStatus()
      const isOpen = open === props.sessionId
      React.useEffect(() => { if (status === null) void refresh() }, [])
      const connected = status !== null && status.connected === true
      const label = connected && status.login ? status.login : t('composerHint')
      return React.createElement('button', {
        type: 'button',
        className: 'ghp-trigger' + (isOpen ? ' ghp-open' : ''),
        title: connected ? t('connectedAs') + ' ' + status.login : t('connect'),
        'aria-label': t('connect'),
        onClick: () => setOpen(props.sessionId, !isOpen),
      },
        React.createElement(Octocat, null),
        React.createElement('span', null, label),
        React.createElement('span', { className: 'ghp-dot' + (connected ? ' ghp-on' : '') }, null))
    }

    // ── overlay ────────────────────────────────────────────────────────────

    function Panel(props) {
      const open = useOpen()
      const ref = React.useRef(null)
      const isOpen = open === props.sessionId
      // Close on any pointer press outside the panel, or on Escape. A document
      // listener is used instead of a backdrop layer so nothing dims or blocks
      // the conversation behind the panel.
      React.useEffect(() => {
        if (!isOpen) return undefined
        const close = () => setOpen(props.sessionId, false)
        const onPointerDown = (event) => {
          const node = ref.current
          const target = event.target
          if (node !== null && target !== null && !node.contains(target)) close()
        }
        const onKeyDown = (event) => { if (event.key === 'Escape') close() }
        document.addEventListener('pointerdown', onPointerDown, true)
        document.addEventListener('keydown', onKeyDown, true)
        return () => {
          document.removeEventListener('pointerdown', onPointerDown, true)
          document.removeEventListener('keydown', onKeyDown, true)
        }
      }, [isOpen, props.sessionId])
      if (!isOpen) return null
      return React.createElement('div', { className: 'ghp-anchor' },
        React.createElement(ConnectPanel, { onClose: () => setOpen(props.sessionId, false), innerRef: ref }))
    }

    function ConnectPanel(props) {
      const status = useStatus()
      const [busy, setBusy] = React.useState('')
      const [error, setError] = React.useState('')
      const [token, setToken] = React.useState('')
      const [device, setDevice] = React.useState(null)

      React.useEffect(() => { void refresh() }, [])

      const run = async (key, fn) => {
        setBusy(key)
        setError('')
        try { await fn() } catch (err) { setError(err && err.message ? err.message : String(err)) } finally { setBusy('') }
      }

      const signInWithGh = () => run('gh', async () => {
        const result = await api(R.loginGh, {})
        setStatus({ ...(await refresh()), connected: true, login: result.login })
      })

      const signInWithPat = () => run('pat', async () => {
        if (token.trim() === '') return
        await api(R.loginPat, { token: token.trim() })
        setToken('')
        await refresh()
      })

      const signInWithBrowser = () => run('device', async () => {
        const start = await api(R.deviceStart, {})
        setDevice({ sessionId: start.sessionId, userCode: start.userCode, verificationUri: start.verificationUri, interval: start.interval })
      })

      React.useEffect(() => {
        if (device === null) return undefined
        let alive = true
        let timer = null
        const tick = async () => {
          try {
            const poll = await api(R.devicePoll, { sessionId: device.sessionId })
            if (!alive) return
            if (poll.status === 'success') {
              setDevice(null)
              await refresh()
              return
            }
            if (poll.status === 'expired' || poll.status === 'denied' || poll.status === 'error') {
              setDevice(null)
              setError(poll.status === 'denied' ? 'access was denied' : poll.status === 'expired' ? 'the code expired; try again' : (poll.message || 'sign-in failed'))
              return
            }
          } catch (err) {
            if (alive) setError(err && err.message ? err.message : String(err))
          }
          if (alive) timer = setTimeout(tick, Math.max(5, device.interval || 5) * 1000)
        }
        timer = setTimeout(tick, Math.max(5, device.interval || 5) * 1000)
        return () => { alive = false; if (timer !== null) clearTimeout(timer) }
      }, [device])

      const signOut = () => run('out', async () => {
        await api(R.logout, {})
        await refresh()
      })

      const connected = status !== null && status.connected === true
      const oauthReady = status !== null && status.oauth && status.oauth.clientIdConfigured === true
      const ghReady = status !== null && status.gh && status.gh.installed === true && status.gh.authenticated === true
      const readOnly = status !== null && status.readOnly === true

      return React.createElement('div', { className: 'ghp-panel', role: 'dialog', 'aria-label': t('title'), ref: props.innerRef },
        React.createElement('div', { className: 'ghp-head' }, React.createElement(Octocat, null), t('title')),
        React.createElement('div', { className: 'ghp-sub' }, connected ? t('connectedAs') + ' ' + (status.login || 'GitHub') : t('description')),

        connected
          ? React.createElement('div', null,
            React.createElement('div', { className: 'ghp-row' }, React.createElement('span', { className: 'ghp-key' }, t('account')), React.createElement('span', { className: 'ghp-val' }, status.login || '—')),
            React.createElement('div', { className: 'ghp-row' }, React.createElement('span', { className: 'ghp-key' }, t('host')), React.createElement('span', { className: 'ghp-val' }, status.host || 'github.com')),
            React.createElement('div', { className: 'ghp-row' }, React.createElement('span', { className: 'ghp-key' }, t('scopes')), React.createElement('span', { className: 'ghp-val' }, (status.scopes || []).join(', ') || '—')),
            React.createElement('div', { className: 'ghp-row' }, React.createElement('span', { className: 'ghp-key' }, t('credential')), React.createElement('span', { className: 'ghp-val' }, status.tokenType || '—')),
            readOnly ? React.createElement('div', { className: 'ghp-hint' }, t('readOnly')) : null,
            React.createElement('div', { className: 'ghp-actions' },
              React.createElement('button', { type: 'button', className: 'ghp-btn', onClick: () => void refresh() }, t('refresh')),
              React.createElement('button', { type: 'button', className: 'ghp-btn', disabled: busy !== '', onClick: signOut }, t('disconnect'))))
          : React.createElement('div', null,
            ghReady
              ? React.createElement('div', { className: 'ghp-section' },
                React.createElement('button', { type: 'button', className: 'ghp-btn ghp-primary', disabled: busy !== '', onClick: signInWithGh }, busy === 'gh' ? t('signingIn') : t('useGh')),
                React.createElement('div', { className: 'ghp-hint' }, t('useGhHint')))
              : React.createElement('div', { className: 'ghp-hint' }, t('noGh')),

            oauthReady
              ? React.createElement('div', { className: 'ghp-section' },
                device === null
                  ? React.createElement('button', { type: 'button', className: 'ghp-btn', disabled: busy !== '', onClick: signInWithBrowser }, t('browser'))
                  : React.createElement('div', null,
                    React.createElement('div', { className: 'ghp-label' }, t('browserHint')),
                    React.createElement('div', { className: 'ghp-code' }, device.userCode),
                    React.createElement('a', { className: 'ghp-link', href: device.verificationUri, target: '_blank', rel: 'noreferrer noopener' }, t('openGithub') + ' ↗'),
                    React.createElement('div', { className: 'ghp-hint' }, t('waiting')),
                    React.createElement('div', { className: 'ghp-actions' }, React.createElement('button', { type: 'button', className: 'ghp-btn', onClick: () => setDevice(null) }, t('cancel')))))
              : React.createElement('div', { className: 'ghp-section' }, React.createElement('div', { className: 'ghp-hint' }, t('noOauth'))),

            React.createElement('div', { className: 'ghp-section' },
              React.createElement('div', { className: 'ghp-label' }, t('pat')),
              React.createElement('input', {
                className: 'ghp-input',
                type: 'password',
                autoComplete: 'off',
                spellCheck: false,
                placeholder: t('patPlaceholder'),
                value: token,
                onChange: (event) => setToken(event.target.value),
              }),
              React.createElement('div', { className: 'ghp-hint' }, t('patHint')),
              React.createElement('div', { className: 'ghp-actions' },
                React.createElement('button', { type: 'button', className: 'ghp-btn', onClick: props.onClose }, t('close')),
                React.createElement('button', { type: 'button', className: 'ghp-btn ghp-primary', disabled: busy !== '' || token.trim() === '', onClick: signInWithPat }, busy === 'pat' ? t('signingIn') : t('signIn'))))),

        error !== '' ? React.createElement('div', { className: 'ghp-error' }, error) : null)
    }

    // ── settings card ──────────────────────────────────────────────────────

    function SettingsCard(props) {
      const status = useStatus()
      React.useEffect(() => { if (status === null) void refresh() }, [])
      if (props.view === 'summary') return t('description')
      const connected = status !== null && status.connected === true
      return React.createElement('div', { className: 'ghp-card' },
        React.createElement('div', { className: 'ghp-row' }, React.createElement('span', { className: 'ghp-key' }, t('account')), React.createElement('span', { className: 'ghp-val' }, connected ? (status.login || 'GitHub') : t('disconnected'))),
        connected ? React.createElement('div', { className: 'ghp-row' }, React.createElement('span', { className: 'ghp-key' }, t('scopes')), React.createElement('span', { className: 'ghp-val' }, (status.scopes || []).join(', ') || '—')) : null,
        React.createElement('div', { className: 'ghp-hint' }, t('description')))
    }

    // ── locale ─────────────────────────────────────────────────────────────

    let translate = (key) => key
    const t = (key) => translate(key)

    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, { en, zh }), NS + ': dictionaries')
      translate = ctx.locale.bind(NS)
      ctx.effect(adoptStyles, NS + ': styles')
      ctx.effect(() => {
        void refresh()
        const timer = setInterval(() => { void refresh() }, 60_000)
        return () => clearInterval(timer)
      }, NS + ': status polling')

      ctx.slots.inject('conversation.input.left', () => ctx.slots.register(
        { name: 'conversation.input.left', id: 'dsh-github-connect', order: 90, label: () => t('title') },
        (props) => React.createElement(LeftButton, props)))

      ctx.slots.inject('conversation.input.overlay', () => ctx.slots.register(
        { name: 'conversation.input.overlay', id: 'dsh-github-panel', order: 25, label: () => t('title') },
        (props) => React.createElement(Panel, props)))

      ctx.slots.inject('plugins.item', () => ctx.slots.register(
        { name: 'plugins.item', id: NS, order: 120, label: () => t('title'), locale: NS },
        (props) => React.createElement(SettingsCard, props)))
    }

    return { name: NS, inject: ['slots', 'locale'], apply }
  },
})
