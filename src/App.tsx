import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { listen } from '@tauri-apps/api/event'
import { invoke } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import {
  Activity, AppWindow, ArrowDownToLine, ArrowLeft, ArrowRight, Check, CheckCircle2,
  ChevronRight, CircleAlert, FolderOpen, Globe2, LayoutGrid, LoaderCircle, Monitor,
  ExternalLink, Plus, Search, Settings2, Terminal, Trash2, Upload, X,
} from 'lucide-react'
import { api, dateLabel, desktop, host, initialDraft, website, type Build, type Draft } from './model'

type Page = 'dashboard' | 'create' | 'customize' | 'build' | 'apps'
type Theme = 'system' | 'light' | 'dark'
const themeKey = 'dexto.theme'
const navigation = [
  { page: 'dashboard', title: 'Dashboard', icon: LayoutGrid },
  { page: 'create', title: 'Create App', icon: Plus },
  { page: 'build', title: 'Builds', icon: Activity },
  { page: 'apps', title: 'My Apps', icon: AppWindow },
] as const

const status = {
  building: 'In progress', succeeded: 'Completed', failed: 'Failed', interrupted: 'Interrupted',
}
const stages = [
  { key: 'preparing', name: 'Prepare build' },
  { key: 'compiling', name: 'Compile application' },
  { key: 'packaging', name: 'Package installer' },
] as const

function Brand() {
  return <div className="brand"><span className="brand-mark"><AppWindow size={22} strokeWidth={2.2} /></span><div><strong>Dexto</strong><small>Your Web. Your Desktop.</small></div></div>
}

function AppIcon({ icon }: { icon?: string }) {
  return <span className="app-icon">{icon ? <img src={icon} alt="" /> : <Globe2 size={19} />}</span>
}

function Badge({ build }: { build: Build }) {
  return <span className={'badge ' + build.status}><i />{status[build.status]}</span>
}

function Empty({ title, children, icon = <AppWindow size={23} /> }: { title: string; children: ReactNode; icon?: ReactNode }) {
  return <div className="empty"><div className="empty-icon">{icon}</div><h3>{title}</h3>{children}</div>
}

function App() {
  const [theme, setTheme] = useState<Theme>(() => {
    const saved = localStorage.getItem(themeKey)
    return saved === 'light' || saved === 'dark' ? saved : 'system'
  })
  const [page, setPage] = useState<Page>('dashboard')
  const [draft, setDraft] = useState<Draft>(initialDraft)
  const [builds, setBuilds] = useState<Build[]>([])
  const [selected, setSelected] = useState('')
  const [log, setLog] = useState('')
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [starting, setStarting] = useState(false)
  const [removing, setRemoving] = useState<Build>()
  const [deleting, setDeleting] = useState(false)
  const upload = useRef<HTMLInputElement>(null)
  const consoleRef = useRef<HTMLPreElement>(null)
  const removeDialog = useRef<HTMLDialogElement>(null)
  const build = builds.find(item => item.id === selected) ?? builds[0]
  const buildId = build?.id
  const running = builds.some(item => item.status === 'building')
  const apps = builds.filter(item => item.status === 'succeeded' && !item.removed)
  const matching = apps.filter(item => [item.name, item.url, item.description].some(value => value.toLowerCase().includes(query.trim().toLowerCase())))

  useEffect(() => {
    const system = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = () => {
      document.documentElement.dataset.theme = theme === 'system' ? (system.matches ? 'dark' : 'light') : theme
    }
    apply()
    localStorage.setItem(themeKey, theme)
    if (desktop) void getCurrentWindow().setTheme(theme === 'system' ? null : theme).catch(cause => setError(String(cause)))
    if (theme === 'system') system.addEventListener('change', apply)
    return () => system.removeEventListener('change', apply)
  }, [theme])

  useEffect(() => {
    if (!desktop) return
    let cancelled = false
    let pending = false
    async function refresh() {
      if (pending) return
      pending = true
      try {
        const next = await api.list()
        if (cancelled) return
        setBuilds(next)
        if (page === 'build' && buildId) {
          const contents = await api.log(buildId)
          if (!cancelled) setLog(contents)
        }
      } catch (cause) {
        if (!cancelled) setError(String(cause))
      } finally {
        pending = false
      }
    }
    void refresh()
    const timer = running ? window.setInterval(refresh, 800) : undefined
    const subscriptions = [
      listen('build-changed', () => void refresh()),
      listen<string>('build-error', event => setError(event.payload)),
      listen('build-in-progress', () => setError('Keep Dexto open while the installer build is running.')),
    ]
    for (const subscription of subscriptions) {
      void subscription.catch(cause => { if (!cancelled) setError(String(cause)) })
    }
    return () => {
      cancelled = true
      window.clearInterval(timer)
      for (const subscription of subscriptions) void subscription.then(unlisten => unlisten(), () => {})
    }
  }, [page, buildId, running])

  useEffect(() => {
    if (consoleRef.current) consoleRef.current.scrollTop = consoleRef.current.scrollHeight
  }, [log, page])

  useEffect(() => {
    if (removing) removeDialog.current?.showModal()
  }, [removing])

  function go(next: Page) {
    setError('')
    if (next !== 'build') setLog('')
    setPage(next)
  }
  function newApp() {
    setDraft(initialDraft)
    go('create')
  }
  function openBuild(item: Build) {
    if (item.id !== buildId) setLog('')
    setSelected(item.id)
    go('build')
  }
  function update<K extends keyof Draft>(key: K, value: Draft[K]) {
    setDraft(current => ({ ...current, [key]: value }))
    setError('')
  }
  function continueToCustomize(event: FormEvent) {
    event.preventDefault()
    try {
      const url = website(draft.url)
      const name = draft.name.trim()
      if (!/^[a-zA-Z0-9\u4e00-\u9fff][a-zA-Z0-9\u4e00-\u9fff .-]*$/u.test(name) || name.endsWith('.')
        || /^(con|prn|aux|nul|com[1-9]|lpt[1-9]) *(?:\.|$)/i.test(name)) {
        throw new Error('Use letters A–Z, Chinese characters, numbers, spaces, dots or hyphens for the app name.')
      }
      setDraft(current => ({ ...current, url: url.href, name }))
      go('customize')
    } catch (cause) {
      setError(cause instanceof Error && cause.message !== 'Invalid URL' ? cause.message : 'Enter a complete website URL, such as https://example.com.')
    }
  }
  async function selectIcon(file?: File) {
    if (!file) return
    if (file.size > 1024 * 1024 || !/\.(png|ico)$/i.test(file.name)) {
      setError('Choose a PNG or ICO image up to 1 MB.')
      return
    }
    const encoded = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.onerror = () => reject(new Error('The icon could not be read.'))
      reader.readAsDataURL(file)
    }).catch(cause => { setError(String(cause)); return '' })
    if (encoded) update('icon', encoded.replace(/^data:[^;]*;/, file.name.toLowerCase().endsWith('.png') ? 'data:image/png;' : 'data:image/x-icon;'))
  }
  async function start(event: FormEvent) {
    event.preventDefault()
    setStarting(true)
    setError('')
    try {
      const record = await api.start(draft)
      setBuilds(current => [record, ...current.filter(item => item.id !== record.id)])
      openBuild(record)
    } catch (cause) {
      setError(String(cause))
    } finally {
      setStarting(false)
    }
  }
  async function openOutput(id: string) {
    try { await api.open(id) }
    catch (cause) { setError(String(cause)) }
  }
  async function confirmRemoval() {
    if (!removing || deleting) return
    setDeleting(true)
    try {
      await api.remove(removing.id)
      setBuilds(current => current.map(item => item.id === removing.id ? { ...item, removed: true } : item))
      removeDialog.current?.close()
    } catch (cause) {
      removeDialog.current?.close()
      setError(String(cause))
    } finally {
      setDeleting(false)
    }
  }

  function renderHistory(items: Build[]) {
    if (!items.length) return <Empty title="No builds yet" icon={<Activity size={22} />}>
      <p>Your builds will appear here after you create an app.</p>
      <button className="text-button" onClick={() => go('create')}>Create an app <ArrowRight size={15} /></button>
    </Empty>
    return <div className="activity-list">{items.map(item => <button className="activity-row" key={item.id} onClick={() => openBuild(item)}>
      <AppIcon icon={item.icon} /><span className="row-name"><strong>{item.name}</strong><small>{host(item.url)}</small></span>
      <Badge build={item} /><time>{dateLabel(item.createdAt)}</time><ChevronRight size={17} className="muted" />
    </button>)}</div>
  }

  return <div className="shell">
    <aside className="sidebar">
      <Brand />
      <div className="nav-group">
        <p>Workspace</p>
        <nav aria-label="Workspace">{navigation.map(({page: item, title, icon: Icon}) => {
          const active = page === item || item === 'create' && page === 'customize'
          return <button key={item} className={active ? 'nav-link active' : 'nav-link'} aria-current={active ? 'page' : undefined} onClick={() => go(item)}><Icon size={19} /><span>{title}</span>{active && <i />}</button>
        })}</nav>
      </div>
      <div className="sidebar-footer" title="Created by Ahmad Hassan"><Monitor size={17} /><span>Created by Ahmad Hassan</span></div>
    </aside>

    <main className="workspace">
      <header className="topbar">
        <div className="breadcrumb"><span>Dexto</span><ChevronRight size={15} /><strong>{page === 'customize' ? 'Customize' : navigation.find(item => item.page === page)?.title}</strong></div>
        <div className="topbar-actions">
          <label className="theme-control"><span>Theme</span><select value={theme} onChange={event => setTheme(event.target.value as Theme)}><option value="system">System</option><option value="light">Light</option><option value="dark">Dark</option></select></label>
          <a className="button secondary support-button" href="https://github.com/ahmadhss9" target="_blank" rel="noopener noreferrer" title="Support on GitHub" aria-label="Support on GitHub" onClick={event => {
            if (!desktop) return
            event.preventDefault()
            void invoke('open_support').catch(cause => setError(String(cause)))
          }}><ExternalLink size={16} /><span>Support on GitHub</span></a>
        </div>
      </header>
      <div className="content">
        {error && <div role="alert" className="notice danger"><CircleAlert size={19} /><span>{error}</span><button className="icon-button" aria-label="Dismiss error" onClick={() => setError('')}><X size={17} /></button></div>}
        {page === 'dashboard' && <>
          <div className="page-heading"><h1>Dashboard</h1><p>Your workspace for creating and managing desktop apps.</p></div>
          <section className="hero">
            <div className="hero-copy"><h2>Your Web.<br />Your Desktop.</h2><p>Turn the sites you use every day into standalone Windows apps.</p><button className="button hero-button" onClick={newApp}><Plus size={19} /> Create new app <ArrowRight size={17} /></button></div>
            <div className="hero-art" aria-hidden="true">
              <div className="art-orbit orbit-one" /><div className="art-orbit orbit-two" />
              <div className="art-window back-window"><div className="art-title"><i /><i /><i /></div><div className="art-url"><Globe2 size={14} /><span /></div><div className="art-lines"><b /><b /><b /></div></div>
              <div className="art-window front-window"><div className="art-title"><i /><i /><i /></div><div className="art-body"><div><AppWindow size={32} strokeWidth={1.6} /></div><span /><span /></div></div>
              <div className="art-arrow"><ArrowRight size={19} /></div>
            </div>
          </section>
          <div className="stats">
            <Stat icon={<AppWindow size={21} />} label="Apps created" value={builds.filter(item => item.status === 'succeeded').length} />
            <Stat icon={<Activity size={21} />} label="Total builds" value={builds.length} />
            <Stat icon={<CheckCircle2 size={21} />} label="Latest build" value={builds[0] ? status[builds[0].status] : '—'} />
          </div>
          <section className="panel dashboard-activity"><div className="panel-head"><div><h2>Recent build activity</h2><p>Track your latest desktop app builds.</p></div><button className="text-button" onClick={() => go('build')}>View all builds <ArrowRight size={15} /></button></div>{renderHistory(builds.slice(0, 4))}</section>
          {apps.length > 0 && <section className="panel"><div className="panel-head"><h2>Recently created apps</h2><button className="text-button" onClick={() => go('apps')}>My Apps <ArrowRight size={15} /></button></div>{renderHistory(apps.slice(0, 3))}</section>}
        </>}

        {(page === 'create' || page === 'customize') && <>
          <div className="page-heading"><h1>{page === 'create' ? 'Create an app' : 'Customize your app'}</h1><p>{page === 'create' ? 'Start with a website and give your desktop app its own identity.' : 'Choose how your desktop app opens and handles links.'}</p></div>
          <div className="steps" aria-label="Creation steps"><span className={page === 'create' ? 'current' : 'done'}><b>{page === 'create' ? '1' : <Check size={14} />}</b> App details</span><ChevronRight size={16} /><span className={page === 'customize' ? 'current' : ''}><b>2</b> Customize</span><ChevronRight size={16} /><span><b>3</b> Build</span></div>
          <div className="editor-grid">
            {page === 'create' ? <form className="panel editor" onSubmit={continueToCustomize}>
              <h2>App details</h2>
              <label>Website URL<div className="input-with-icon"><Globe2 size={18} /><input type="url" placeholder="https://example.com" value={draft.url} maxLength={2048} required onChange={event => update('url', event.target.value)} /></div></label>
              <label>Application name<input placeholder="My Desktop App" value={draft.name} maxLength={48} required onChange={event => update('name', event.target.value)} /></label>
              <label>Application description <small>Optional</small><textarea placeholder="What is this app for?" value={draft.description} maxLength={300} rows={3} onChange={event => update('description', event.target.value)} /><span className="field-help">Shown in your Dexto library.</span></label>
              <div><div className="field-title">Application icon <small>Optional</small></div><input ref={upload} className="sr-only" tabIndex={-1} type="file" accept=".png,.ico" aria-label="Application icon file" onChange={event => { void selectIcon(event.target.files?.[0]); event.target.value = '' }} />
                <div className="upload-row"><button type="button" className="button secondary" onClick={() => upload.current?.click()}><Upload size={17} />{draft.icon ? 'Change icon' : 'Upload icon'}</button>{draft.icon && <button type="button" className="text-button" onClick={() => update('icon', '')}>Remove icon</button>}<span>PNG or ICO · up to 1 MB</span></div>
              </div>
              <div className="form-actions"><button className="button primary">Continue <ArrowRight size={17} /></button></div>
            </form> : <form className="panel editor" onSubmit={start}>
              <h2><Monitor size={20} /> Window</h2>
              <div className="dimensions">
                <label>Width (px)<input type="number" min="320" max="3840" required value={draft.width || ''} onChange={event => update('width', Number(event.target.value))} /></label>
                <label>Height (px)<input type="number" min="240" max="2160" required value={draft.height || ''} onChange={event => update('height', Number(event.target.value))} /></label>
              </div>
              <Toggle title="Resizable window" info="Allow the window to be resized." checked={draft.resizable} onChange={value => update('resizable', value)} />
              <Toggle title="Always on top" info="Keep this window above other windows." checked={draft.alwaysOnTop} onChange={value => update('alwaysOnTop', value)} />
              <label>Appearance<select value={draft.darkMode ? 'dark' : 'system'} onChange={event => update('darkMode', event.target.value === 'dark')}><option value="system">System default</option><option value="dark">Dark where supported</option></select></label>
              <h2 className="settings-heading"><Settings2 size={20} /> Navigation</h2>
              <Toggle title="Keep external links in the app" info="Open links to other websites inside the app." checked={draft.internalNavigation} onChange={value => update('internalNavigation', value)} />
              <Toggle title="Allow new windows" info="Let the website open pop-ups, including sign-in windows." checked={draft.newWindow} onChange={value => update('newWindow', value)} />
              <Toggle title="Find in page" info="Search page text with Ctrl+F." checked={draft.enableFind} onChange={value => update('enableFind', value)} />
              {(!desktop || running) && <p className="notice"><CircleAlert size={17} />{desktop ? 'A build is already running.' : 'Open Dexto for Windows to generate an installer.'}</p>}
              <div className="form-actions spread"><button type="button" className="button secondary" onClick={() => go('create')}><ArrowLeft size={17} /> Back</button><button className="button primary" disabled={!desktop || starting || running}><ArrowDownToLine size={17} /> {starting ? 'Starting…' : 'Build installer'}</button></div>
            </form>}
            <section className="panel preview"><h2>App preview</h2><div className={draft.darkMode ? 'preview-window dark-preview' : 'preview-window'}><div><i /><i /><i /></div><section><AppIcon icon={draft.icon} /><strong>{draft.name || 'Your app'}</strong><p>{host(draft.url) || 'example.com'}</p></section></div><div className="preview-meta"><Monitor size={17} /> {draft.width || '—'} × {draft.height || '—'} px</div></section>
          </div>
        </>}

        {page === 'build' && <>
          <div className="page-heading"><h1>Builds</h1><p>Follow packaging progress and find your Windows installers.</p></div>
          {build && <section className="panel build-detail">
            <div className="panel-head"><div className="build-name"><AppIcon icon={build.icon} /><div><h2>{build.name}</h2><p>{host(build.url)}</p></div></div><Badge build={build} /></div>
            <div className="build-body">
              <ol className="build-stages" aria-label="Build progress">{stages.map((stage, index) => {
                const current = stages.findIndex(item => item.key === build.stage)
                const complete = build.status === 'succeeded' || index < current
                const active = build.status === 'building' && index === current
                return <li key={stage.key} className={complete ? 'done' : active ? 'current' : ''} aria-current={active ? 'step' : undefined}><span>{complete ? <Check size={16} /> : active ? <LoaderCircle className="spin" size={16} /> : index + 1}</span>{stage.name}</li>
              })}</ol>
              {build.status === 'succeeded' && !build.removed && <div className="notice success"><CheckCircle2 size={21} /><div><strong>Installer ready</strong><p>{[build.outputPath, build.installer].join('\\')}</p></div><button className="button secondary" onClick={() => void openOutput(build.id)}><FolderOpen size={16} /> Open folder</button></div>}
              {build.status === 'succeeded' && build.removed && <div className="notice"><CircleAlert size={18} />The local installer was removed.</div>}
              {build.error && <div className="notice danger"><CircleAlert size={20} /><div>{build.error}</div></div>}
              <div className="console"><div><Terminal size={16} /> Build log</div><pre ref={consoleRef} tabIndex={0}>{log || (build.status === 'building' ? 'Waiting for build output…' : 'No build output recorded.')}</pre></div>
            </div>
          </section>}
          <section className="panel"><div className="panel-head"><h2>Build history</h2><span className="muted">{builds.length} {builds.length === 1 ? 'build' : 'builds'}</span></div>{renderHistory(builds)}</section>
        </>}

        {page === 'apps' && <>
          <div className="page-heading heading-action"><div><h1>My Apps</h1><p>Find and manage the desktop apps you’ve created.</p></div><button className="button primary" onClick={newApp}><Plus size={19} /> Create new app</button></div>
          <section className="panel">
            <div className="panel-head"><h2>App library</h2><div className="input-with-icon search"><Search size={17} /><input type="search" aria-label="Search apps" placeholder="Search apps" value={query} onChange={event => setQuery(event.target.value)} /></div></div>
            {!matching.length ? <Empty title={apps.length ? 'No matching apps' : 'No apps yet'}><p>{apps.length ? 'Try another name or website.' : 'Completed apps will appear here with their installer locations.'}</p>{!apps.length && <button className="text-button" onClick={() => go('create')}>Create an app <ArrowRight size={15} /></button>}</Empty> :
              <div className="library">{matching.map(item => <article key={item.id} className="library-row">
                <AppIcon icon={item.icon} /><div className="row-name"><strong>{item.name}</strong><small>{host(item.url)} · {dateLabel(item.createdAt)}</small>{item.description && <p>{item.description}</p>}<small title={item.outputPath}>{item.outputPath}</small></div>
                <button className="button secondary" onClick={() => void openOutput(item.id)}><FolderOpen size={16} /> Open folder</button><button className="icon-button remove" aria-label={'Remove local installer for ' + item.name} title="Remove local installer" onClick={() => setRemoving(item)}><Trash2 size={18} /></button>
              </article>)}</div>}
          </section>
        </>}
      </div>
    </main>
    <dialog className="remove-dialog" ref={removeDialog} aria-labelledby="remove-title" onClose={() => setRemoving(undefined)} onCancel={event => { if (deleting) event.preventDefault() }}>
      <h2 id="remove-title">Remove local installer?</h2><p>Remove the installer for <strong>{removing?.name}</strong> from this device and from My Apps. Installed copies and build history will remain available.</p>
      <div className="form-actions"><button autoFocus className="button secondary" disabled={deleting} onClick={() => removeDialog.current?.close()}>Cancel</button><button className="button destructive" disabled={deleting} onClick={() => void confirmRemoval()}>{deleting ? 'Removing…' : 'Remove installer'}</button></div>
    </dialog>
  </div>
}

function Stat({ icon, label, value }: { icon: ReactNode; label: string; value: number | string }) {
  return <div className="panel stat"><div className="stat-icon">{icon}</div><div><p>{label}</p><strong>{value}</strong></div></div>
}

function Toggle({ title, info, checked, onChange }: { title: string; info: string; checked: boolean; onChange: (value: boolean) => void }) {
  return <label className="toggle"><span><strong>{title}</strong><small>{info}</small></span><input type="checkbox" role="switch" checked={checked} onChange={event => onChange(event.target.checked)} /><span className="switch" aria-hidden="true" /></label>
}

export default App
