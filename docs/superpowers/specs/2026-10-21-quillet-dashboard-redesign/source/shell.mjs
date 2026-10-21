// Three shell layouts for the dashboard, on the same Content page.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'

const here = import.meta.dirname
const out = path.join(here, 'shell-out')
mkdirSync(out, { recursive: true })
const head = readFileSync(path.join(here, 'src/head.html'), 'utf8')

const icon = (body, cls = 'size-4') =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="${cls} shrink-0">${body}</svg>`
const I = {
  file: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/>',
  image: '<rect width="18" height="18" x="3" y="3" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>',
  puzzle: '<path d="M15.39 4.39a1 1 0 0 0 1.68-.474 2.5 2.5 0 1 1 3.014 3.015 1 1 0 0 0-.474 1.68l1.683 1.682a2.414 2.414 0 0 1 0 3.414L19.61 15.39a1 1 0 0 1-1.68-.474 2.5 2.5 0 1 0-3.014 3.015 1 1 0 0 1 .474 1.68l-1.683 1.682a2.414 2.414 0 0 1-3.414 0L8.61 19.61a1 1 0 0 0-1.68.474 2.5 2.5 0 1 1-3.014-3.015 1 1 0 0 0 .474-1.68l-1.683-1.682a2.414 2.414 0 0 1 0-3.414L4.39 8.61a1 1 0 0 1 1.68.474 2.5 2.5 0 1 0 3.014-3.015 1 1 0 0 1-.474-1.68l1.683-1.682a2.414 2.414 0 0 1 3.414 0z"/>',
  swap: '<path d="m16 3 4 4-4 4"/><path d="M20 7H4"/><path d="m8 21-4-4 4-4"/><path d="M4 17h16"/>',
  gear: '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
  folder: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  right: '<path d="m9 18 6-6-6-6"/>',
  updown: '<path d="m7 15 5 5 5-5"/><path d="m7 9 5-5 5 5"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  monitor: '<rect width="20" height="14" x="2" y="3" rx="2"/><line x1="8" x2="16" y1="21" y2="21"/><line x1="12" x2="12" y1="17" y2="21"/>',
  braces: '<path d="M8 3H7a2 2 0 0 0-2 2v5a2 2 0 0 1-2 2 2 2 0 0 1 2 2v5c0 1.1.9 2 2 2h1"/><path d="M16 21h1a2 2 0 0 0 2-2v-5c0-1.1.9-2 2-2a2 2 0 0 1-2-2V5a2 2 0 0 0-2-2h-1"/>',
  panel: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/>',
}
const mark = (px, id) => `
<svg viewBox="0 0 64 64" width="${px}" height="${px}" aria-hidden="true" class="shrink-0">
  <defs><linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="64" y2="64">
    <stop offset="0" stop-color="var(--brand)"/><stop offset="1" stop-color="var(--brand-2)"/></linearGradient></defs>
  <rect width="64" height="64" rx="16" fill="url(#${id})"/>
  <circle cx="30" cy="29" r="15" fill="none" stroke="#fff" stroke-width="7"/>
  <path d="M36 39 L44 33 L52 53 Z" fill="#fff"/>
  <line x1="44.5" y1="41" x2="48.5" y2="49" stroke="url(#${id})" stroke-width="1.8" stroke-linecap="round"/>
</svg>`

function page(file, title, body, theme = '') {
  writeFileSync(path.join(out, file), head.replace('__THEME__', theme).replace('__TITLE__', title) + body + '\n</body></html>\n')
}

const SECTIONS = [
  ['Content', I.file, true],
  ['Media', I.image],
  ['Components', I.puzzle],
  ['Promote', I.swap],
  ['Settings', I.gear],
]

/** The header every layout shares: where you are, which environment, and you. */
function header({ tabs = false } = {}) {
  return `
<header class="flex h-14 shrink-0 items-center gap-3 border-b bg-background px-4">
  <a class="flex items-center gap-2 pr-1">${mark(26, 'hm' + (tabs ? 't' : ''))}</a>
  <span class="text-muted-foreground/60">/</span>
  <button class="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm font-medium hover:bg-muted">
    <span class="grid size-5 place-items-center rounded bg-muted text-[10px] font-semibold text-on-muted">AM</span>
    Acme Marketing ${icon(I.updown, 'size-3.5 text-muted-foreground')}
  </button>
  <span class="text-muted-foreground/60">/</span>
  <button class="flex items-center gap-2 rounded-md border px-2.5 py-1 text-sm">
    <span class="size-2 rounded-full bg-[oklch(0.65_0.15_150)]"></span>Prod ${icon(I.down, 'size-3.5 text-muted-foreground')}
  </button>
  ${tabs ? '' : ''}
  <div class="ml-auto flex items-center gap-2">
    <button class="flex h-8 w-64 items-center gap-2 rounded-lg border bg-muted/40 px-2.5 text-sm text-muted-foreground">${icon(I.search, 'size-3.5')}Search content<kbd class="ml-auto rounded border bg-background px-1.5 font-mono text-[10px]">⌘K</kbd></button>
    <button class="grid size-8 place-items-center rounded-md text-muted-foreground">${icon(I.monitor)}</button>
    <button class="grid size-8 place-items-center rounded-full bg-[oklch(0.17_0_0)] text-xs font-semibold text-white">IK</button>
  </div>
</header>`
}

/** The tree, as it is today: four kinds, each a section. */
function tree({ compact = false } = {}) {
  const group = (label, rows) => `
  <div class="flex flex-col gap-0.5">
    <button class="flex items-center gap-1 px-2 py-1 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">${icon(I.down, 'size-3')}${label}</button>
    ${rows}
  </div>`
  const row = (name, n, i = I.folder, on = false) =>
    `<a class="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm ${on ? 'bg-muted font-medium' : 'text-foreground/90 hover:bg-muted/60'}">${icon(i, 'size-4 text-muted-foreground')}<span class="flex-1 truncate">${name}</span>${n ? `<span class="text-xs text-muted-foreground">${n}</span>` : ''}</a>`
  return `
<div class="flex flex-col gap-3 ${compact ? '' : ''}">
  <div class="flex h-8 items-center gap-2 rounded-lg border px-2.5 text-sm text-muted-foreground">${icon(I.search, 'size-3.5')}Filter the tree</div>
  ${group('Pages', row('pages', 3, I.folder, true))}
  ${group('Documents', row('guides', 2) + row('legal', 1) + row('notes', 1))}
  ${group('Component instances', row('landing', 2))}
  ${group('Components', row('cta', '', I.braces) + row('hero', '', I.braces) + row('page', '', I.braces))}
</div>`
}

/** The page itself, the same in every layout so only the shell differs. */
function content() {
  const badge = (t) => `<span class="rounded-md bg-muted px-1.5 py-0.5 text-xs text-on-muted">${t}</span>`
  const status = (t) =>
    t === 'live'
      ? `<span class="inline-flex items-center gap-1.5 text-xs"><span class="size-1.5 rounded-full bg-[oklch(0.65_0.15_150)]"></span>Published</span>`
      : t === 'changed'
        ? `<span class="inline-flex items-center gap-1.5 text-xs"><span class="size-1.5 rounded-full bg-[oklch(0.75_0.15_75)]"></span>Changed</span>`
        : `<span class="inline-flex items-center gap-1.5 text-xs text-muted-foreground"><span class="size-1.5 rounded-full border border-muted-foreground"></span>Draft</span>`
  const rows = [
    ['Home', 'pages/home', 'Page', 'changed', 'en-US, de-DE'],
    ['Pricing', 'pages/pricing', 'Page', 'live', 'en-US'],
    ['About us', 'pages/about', 'Page', 'draft', 'en-US'],
    ['Getting started', 'guides/getting-started', 'Document', 'live', 'en-US'],
    ['Translations', 'guides/translations', 'Document', 'draft', 'en-US'],
    ['Privacy policy', 'legal/privacy', 'Document', 'live', 'en-US'],
    ['Hero', 'landing/hero', 'Hero', 'live', 'en-US'],
    ['Spring campaign', 'landing/spring-campaign', 'Hero', 'draft', 'en-US'],
  ]
  return `
<div class="flex flex-col gap-6 p-8">
  <div class="flex items-end justify-between gap-4">
    <div>
      <h1 class="text-2xl font-semibold tracking-tight">Content</h1>
      <p class="mt-1 text-sm text-muted-foreground">Everything in Prod: 8 documents, 3 components.</p>
    </div>
    <button class="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary px-3 text-sm font-medium text-primary-foreground">${icon(I.plus)}New</button>
  </div>
  <div class="flex items-center gap-2">
    <div class="flex h-9 flex-1 items-center gap-2 rounded-lg border px-3 text-sm text-muted-foreground">${icon(I.search, 'size-3.5')}Search by title or key</div>
    <div class="flex h-9 items-center gap-2 rounded-lg border px-3 text-sm">All types ${icon(I.down, 'size-3.5 text-muted-foreground')}</div>
    <div class="flex h-9 items-center gap-2 rounded-lg border px-3 text-sm">Any status ${icon(I.down, 'size-3.5 text-muted-foreground')}</div>
  </div>
  <div class="overflow-hidden rounded-xl border bg-card">
    <table class="w-full text-sm">
      <thead class="border-b bg-muted/40 text-left text-xs text-muted-foreground"><tr>
        <th class="px-4 py-2.5 font-medium">Title</th><th class="px-4 py-2.5 font-medium">Type</th><th class="px-4 py-2.5 font-medium">Status</th><th class="px-4 py-2.5 font-medium">Locales</th><th class="px-4 py-2.5 text-right font-medium">Updated</th></tr></thead>
      <tbody class="divide-y">${rows
        .map(
          ([t, k, ty, st, loc]) => `<tr><td class="px-4 py-3"><p class="font-medium">${t}</p><p class="font-mono text-xs text-muted-foreground">${k}</p></td><td class="px-4 py-3">${badge(ty)}</td><td class="px-4 py-3">${status(st)}</td><td class="px-4 py-3 text-xs text-muted-foreground">${loc}</td><td class="px-4 py-3 text-right text-xs text-muted-foreground">2 min ago</td></tr>`,
        )
        .join('')}</tbody>
    </table>
  </div>
</div>`
}

// A — Rail and tree: an icon rail for the sections, the tree beside it.
page('a-rail.html', 'A · Rail and tree', `
<div class="flex h-screen flex-col">
  ${header()}
  <div class="flex min-h-0 flex-1">
    <nav class="flex w-16 shrink-0 flex-col items-center gap-1 border-r bg-sidebar py-3">
      ${SECTIONS.map(([l, i, on]) => `<a class="flex w-14 flex-col items-center gap-1 rounded-lg py-2 text-[10px] font-medium ${on ? 'bg-background text-foreground shadow-sm ring-1 ring-foreground/10' : 'text-muted-foreground hover:text-foreground'}">${icon(i, 'size-5')}${l}</a>`).join('')}
    </nav>
    <aside class="w-64 shrink-0 overflow-y-auto border-r bg-sidebar/60 p-3">${tree()}</aside>
    <main class="min-w-0 flex-1 overflow-y-auto">${content()}</main>
  </div>
</div>`)

// B — One sidebar: the sections at the top, the tree under them.
page('b-sidebar.html', 'B · One sidebar', `
<div class="flex h-screen flex-col">
  ${header()}
  <div class="flex min-h-0 flex-1">
    <aside class="flex w-72 shrink-0 flex-col gap-4 overflow-y-auto border-r bg-sidebar p-3">
      <nav class="flex flex-col gap-0.5">
        ${SECTIONS.map(([l, i, on]) => `<a class="flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm ${on ? 'bg-background font-medium shadow-sm ring-1 ring-foreground/10' : 'text-foreground/80 hover:bg-muted/60'}">${icon(i)}${l}</a>`).join('')}
      </nav>
      <div class="border-t pt-4">${tree()}</div>
    </aside>
    <main class="min-w-0 flex-1 overflow-y-auto">${content()}</main>
  </div>
</div>`)

// C — Sections in the header: tabs under the context bar, the tree only on Content.
page('c-tabs.html', 'C · Sections as tabs', `
<div class="flex h-screen flex-col">
  ${header({ tabs: true })}
  <nav class="flex h-11 shrink-0 items-end gap-1 border-b bg-background px-4">
    ${SECTIONS.map(([l, i, on]) => `<a class="flex items-center gap-2 border-b-2 px-3 pb-2.5 text-sm ${on ? 'border-foreground font-medium' : 'border-transparent text-muted-foreground'}">${icon(i)}${l}</a>`).join('')}
  </nav>
  <div class="flex min-h-0 flex-1">
    <aside class="w-64 shrink-0 overflow-y-auto border-r bg-sidebar p-3">${tree()}</aside>
    <main class="min-w-0 flex-1 overflow-y-auto">${content()}</main>
  </div>
</div>`)


// D — Rail and a contextual panel: the rail holds the sections; the panel is
// whatever the section navigates by (the tree, folders, components, settings).
function rail(active) {
  return `<nav class="flex w-[72px] shrink-0 flex-col items-center gap-1 border-r bg-sidebar py-3">
    ${SECTIONS.map(([l, i]) => `<a class="flex w-[60px] flex-col items-center gap-1 rounded-lg py-2 text-[11px] ${l === active ? 'bg-background font-medium text-foreground shadow-sm ring-1 ring-foreground/10' : 'text-muted-foreground hover:text-foreground'}">${icon(i, 'size-5')}${l}</a>`).join('')}
    <button class="mt-auto grid size-9 place-items-center rounded-lg text-muted-foreground" title="Collapse the panel">${icon(I.panel)}</button>
  </nav>`
}
function panel(title, action, body) {
  return `<aside class="flex w-64 shrink-0 flex-col border-r bg-sidebar/60">
    <div class="flex h-12 items-center justify-between px-4"><p class="text-sm font-semibold">${title}</p>${action}</div>
    <div class="min-h-0 flex-1 overflow-y-auto px-3 pb-3">${body}</div>
  </aside>`
}
const smallBtn = (label) => `<button class="inline-flex h-7 items-center gap-1 rounded-md border bg-background px-2 text-xs font-medium">${icon(I.plus, 'size-3.5')}${label}</button>`

page('d-content.html', 'D · Rail and panel, Content', `
<div class="flex h-screen flex-col">
  ${header()}
  <div class="flex min-h-0 flex-1">
    ${rail('Content')}
    ${panel('Content', smallBtn('New'), tree())}
    <main class="min-w-0 flex-1 overflow-y-auto">${content()}</main>
  </div>
</div>`)

function settingsPage() {
  const row = (title, desc, body) => `
  <div class="grid grid-cols-[220px_minmax(0,1fr)] gap-10 border-b py-8 last:border-b-0">
    <div><h2 class="text-sm font-semibold">${title}</h2><p class="mt-1 text-[13px] leading-relaxed text-muted-foreground">${desc}</p></div>
    <div class="flex flex-col gap-5 rounded-xl border bg-card p-5">${body}</div>
  </div>`
  const field = (label, value, help = '') => `<div class="flex flex-col gap-2"><label class="text-sm font-medium">${label}</label><div class="flex h-8 items-center rounded-lg border px-3 text-sm">${value}</div>${help ? `<p class="text-[13px] text-muted-foreground">${help}</p>` : ''}</div>`
  const chip = (n, t) => `<span class="inline-flex items-center gap-1.5 rounded-full border bg-background py-0.5 pr-1 pl-2.5 text-sm">${n}<span class="font-mono text-xs text-muted-foreground">${t}</span><span class="px-1 text-muted-foreground">×</span></span>`
  return `
<div class="mx-auto flex max-w-4xl flex-col p-8 pb-0">
  <div class="border-b pb-6">
    <h1 class="text-2xl font-semibold tracking-tight">Project</h1>
    <p class="mt-1 text-sm text-muted-foreground">The name, the languages and how sites find this project's content.</p>
  </div>
  ${row('General', 'The name people see in the dashboard. The slug is permanent.', `<div class="grid grid-cols-2 gap-4">${field('Name', 'Acme Marketing')}${field('Slug', '<span class="font-mono text-[13px] text-muted-foreground">/p/acme-marketing</span>', 'Cannot be changed.')}</div>`)}
  ${row('Locales', 'Every locale this project is written in. Documents fall back to the default when a translation is missing.', `<div class="flex flex-col gap-2"><label class="text-sm font-medium">Locales</label><div class="flex min-h-8 flex-wrap items-center gap-1.5 rounded-lg border px-1.5 py-1">${chip('English (United States)', 'en-US')}${chip('German (Germany)', 'de-DE')}${chip('French (France)', 'fr-FR')}</div></div><div class="max-w-xs">${field('Default locale', 'English (United States)')}</div>`)}
  ${row('Search', 'Lets sites ask the delivery API which published pages answer a question.', `<label class="flex items-start gap-3 text-sm"><span class="mt-0.5 grid size-4 place-items-center rounded bg-primary text-[10px] text-primary-foreground">✓</span><span><span class="font-medium">Let sites search published content</span><span class="mt-0.5 block text-[13px] text-muted-foreground">Pages and folders marked not searchable are never included.</span></span></label><div><button class="h-8 rounded-lg border px-3 text-sm">Rebuild search index</button></div>`)}
</div>
<div class="sticky bottom-0 mt-8 border-t bg-background/90 backdrop-blur"><div class="mx-auto flex h-16 max-w-4xl items-center justify-between px-8"><p class="text-[13px] text-muted-foreground">No unsaved changes.</p><button class="h-9 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground opacity-50">Save changes</button></div></div>`
}
const settingsNav = ['Project', 'Environments', 'Keys', 'Webhooks', 'Members']
page('d-settings.html', 'D · Rail and panel, Settings', `
<div class="flex h-screen flex-col">
  ${header()}
  <div class="flex min-h-0 flex-1">
    ${rail('Settings')}
    ${panel('Settings', '', `<nav class="flex flex-col gap-0.5">${settingsNav.map((l, i) => `<a class="rounded-md px-2.5 py-2 text-sm ${i === 0 ? 'bg-background font-medium shadow-sm ring-1 ring-foreground/10' : 'text-foreground/80'}">${l}</a>`).join('')}</nav>`)}
    <main class="min-w-0 flex-1 overflow-y-auto">${settingsPage()}</main>
  </div>
</div>`)

// The same three in the dark theme, for one look at how each carries.
page('d-content-dark.html', 'D · dark', readFileSync(path.join(out, 'd-content.html'), 'utf8').split('<body>')[1].split('</body>')[0], 'dark')
console.log('built')

// ═════════════════════════════════════════════════════════════════════════════
// C, refined: sections as tabs, a left panel only where the section navigates by
// something (the tree on Content, the sections on Settings), and the primary
// colour taken from the brand.
// ═════════════════════════════════════════════════════════════════════════════
const ACCENTS = {
  violet: { light: '#5559e6', hover: '#4447d1', dark: '#6d70f0', label: 'Brand violet', note: '#5559E6 — the mark\'s own colour. White text 5.3:1.' },
  indigo: { light: 'oklch(0.44 0.17 277)', hover: 'oklch(0.39 0.17 277)', dark: 'oklch(0.58 0.17 277)', label: 'Deep indigo', note: 'A darker step of the brand violet. White text about 8:1.' },
  gradient: { light: 'linear-gradient(135deg, #5559e6, #3b3ec0)', hover: 'linear-gradient(135deg, #4a4ee0, #3336ad)', dark: 'linear-gradient(135deg, #6d70f0, #4a4ee0)', label: 'Violet gradient', note: 'Violet into a darker indigo — the mark\'s angle, not its cyan. White text 5.3:1 or better.' },
}
/** Re-points the dashboard's `--primary` at an accent, so every primary control takes it. */
const accentStyle = (a) => `<style>
  :root { --primary: ${a.light.startsWith('linear') ? '#5559e6' : a.light}; --primary-foreground: #fff; --ring: color-mix(in oklab, ${a.light.startsWith('linear') ? '#5559e6' : a.light} 55%, transparent); }
  .dark { --primary: ${a.dark.startsWith('linear') ? '#6d70f0' : a.dark}; --primary-foreground: #fff; }
  .btn-primary { background: ${a.light}; color: #fff; }
  .dark .btn-primary { background: ${a.dark}; }
  .tab-on { border-color: var(--primary); }
</style>`

function tabsRow(active) {
  return `<nav class="flex h-11 shrink-0 items-end gap-1 border-b bg-background px-4">
    ${SECTIONS.map(([l, i]) => `<a class="flex items-center gap-2 border-b-2 px-3 pb-2.5 text-sm ${l === active ? 'tab-on font-medium text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'}">${icon(i)}${l}</a>`).join('')}
  </nav>`
}
const primaryBtn = (label, iconBody = I.plus) => `<button class="btn-primary inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-sm font-medium shadow-sm">${iconBody ? icon(iconBody) : ''}${label}</button>`

function contentC() {
  return content().replace(/<button class="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary[^"]*">[\s\S]*?<\/button>/, primaryBtn('New'))
}
function settingsC() {
  return settingsPage().replace(/<button class="h-9 rounded-lg bg-primary[^"]*">Save changes<\/button>/, '<button class="btn-primary h-9 rounded-lg px-4 text-sm font-medium opacity-60">Save changes</button>')
}
const leftPanel = (title, body) => `<aside class="flex w-64 shrink-0 flex-col border-r bg-sidebar/60">
  <div class="flex h-12 items-center px-4"><p class="text-sm font-semibold">${title}</p></div>
  <div class="min-h-0 flex-1 overflow-y-auto px-3 pb-3">${body}</div></aside>`

function cPage(file, title, accent, active, panelHtml, main, theme = '') {
  page(file, title, accentStyle(accent) + `
<div class="flex h-screen flex-col">
  ${header({ tabs: true })}
  ${tabsRow(active)}
  <div class="flex min-h-0 flex-1">
    ${panelHtml}
    <main class="min-w-0 flex-1 overflow-y-auto">${main}</main>
  </div>
</div>`, theme)
}
const settingsPanel = leftPanel('Settings', `<nav class="flex flex-col gap-0.5">${settingsNav.map((l, i) => `<a class="rounded-md px-2.5 py-2 text-sm ${i === 0 ? 'bg-background font-medium shadow-sm ring-1 ring-foreground/10' : 'text-foreground/80'}">${l}</a>`).join('')}</nav>`)

cPage('c2-content.html', 'C · Content', ACCENTS.violet, 'Content', leftPanel('Content', tree()), contentC())
cPage('c2-settings.html', 'C · Settings', ACCENTS.violet, 'Settings', settingsPanel, settingsC())
cPage('c2-content-dark.html', 'C · Content, dark', ACCENTS.violet, 'Content', leftPanel('Content', tree()), contentC(), 'dark')

// The button colours, side by side, light and dark.
function board(theme) {
  const col = ([key, a]) => `
  <div class="flex flex-col gap-4 rounded-2xl border bg-card p-6" style="--primary:${a.light.startsWith('linear') ? '#5559e6' : (theme ? a.dark : a.light)}">
    <style>.b-${key}{background:${theme ? a.dark : a.light};color:#fff}</style>
    <div><p class="font-semibold">${a.label}</p><p class="mt-1 text-[13px] text-muted-foreground">${a.note}</p></div>
    <div class="flex flex-wrap items-center gap-2">
      <button class="b-${key} inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-sm font-medium shadow-sm">${icon(I.plus)}New</button>
      <button class="b-${key} h-9 rounded-lg px-4 text-sm font-medium shadow-sm">Publish</button>
      <button class="h-9 rounded-lg border bg-background px-3 text-sm font-medium dark:bg-input/30">Cancel</button>
    </div>
    <div class="flex items-end gap-1 border-b">
      <span class="border-b-2 px-3 pb-2 text-sm font-medium" style="border-color:var(--primary)">Content</span>
      <span class="border-b-2 border-transparent px-3 pb-2 text-sm text-muted-foreground">Media</span>
      <span class="border-b-2 border-transparent px-3 pb-2 text-sm text-muted-foreground">Settings</span>
    </div>
    <label class="flex items-center gap-2 text-sm"><span class="grid size-4 place-items-center rounded text-[10px] text-white" style="background:var(--primary)">✓</span>Publish after promoting</label>
    <button class="b-${key} h-10 w-full rounded-lg text-sm font-medium shadow-sm">Sign in</button>
  </div>`
  return `<main class="min-h-screen bg-background p-10">
  <h1 class="text-xl font-semibold">Primary colour — ${theme ? 'dark' : 'light'}</h1>
  <p class="mt-1 text-sm text-muted-foreground">Primary buttons, the active tab, checked boxes and the sign-in button. Secondary buttons stay neutral.</p>
  <div class="mt-6 grid grid-cols-3 gap-5">${Object.entries(ACCENTS).map(col).join('')}</div></main>`
}
page('colors-light.html', 'Colours light', board(''))
page('colors-dark.html', 'Colours dark', board('dark'), 'dark')
console.log('built c2')

// ═════════════════════════════════════════════════════════════════════════════
// The rest of the dashboard in shell C, brand violet.
// ═════════════════════════════════════════════════════════════════════════════
const V = ACCENTS.violet
const outlineBtn = (label, iconBody) => `<button class="inline-flex h-9 items-center gap-1.5 rounded-lg border bg-background px-3 text-sm font-medium dark:bg-input/30">${iconBody ? icon(iconBody) : ''}${label}</button>`
const ghostBtn = (label, iconBody) => `<button class="inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-sm font-medium text-foreground/80 hover:bg-muted">${iconBody ? icon(iconBody) : ''}${label}</button>`
const pageHead = (title, desc, actions = '') => `
  <div class="flex items-end justify-between gap-4">
    <div><h1 class="text-2xl font-semibold tracking-tight">${title}</h1><p class="mt-1 text-sm text-muted-foreground">${desc}</p></div>
    <div class="flex items-center gap-2">${actions}</div>
  </div>`
const card = (body, cls = '') => `<div class="rounded-xl border bg-card ${cls}">${body}</div>`
const I2 = {
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" x2="12" y1="3" y2="15"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/>',
  history: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>',
  ext: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  eye: '<path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/>',
  arrow: '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
  dots: '<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>',
  key: '<path d="m15.5 7.5 2.3 2.3a1 1 0 0 0 1.4 0l2.1-2.1a1 1 0 0 0 0-1.4L19 4"/><path d="m21 2-9.6 9.6"/><circle cx="7.5" cy="15.5" r="5.5"/>',
}
const dot = (c) => `<span class="size-1.5 rounded-full" style="background:${c}"></span>`
const GREEN = 'oklch(0.65 0.15 150)', AMBER = 'oklch(0.75 0.15 75)'

// Projects: the header without a project, and the projects as cards.
function headerHome() {
  return `<header class="flex h-14 shrink-0 items-center gap-3 border-b bg-background px-4">
    ${mark(26, 'hh')}<span class="text-sm font-semibold">Quillet</span>
    <div class="ml-auto flex items-center gap-2"><button class="grid size-8 place-items-center rounded-md text-muted-foreground">${icon(I.monitor)}</button><button class="grid size-8 place-items-center rounded-full bg-[oklch(0.17_0_0)] text-xs font-semibold text-white">IK</button></div></header>`
}
const projectCard = (name, slug, locales, envs, docs, when) => `
  <a class="flex flex-col gap-4 rounded-xl border bg-card p-5 hover:border-foreground/20">
    <div class="flex items-center gap-3"><span class="grid size-10 place-items-center rounded-lg bg-muted text-sm font-semibold text-on-muted">${name.split(' ').map((w) => w[0]).join('').slice(0, 2)}</span>
      <div><p class="font-semibold">${name}</p><p class="font-mono text-xs text-muted-foreground">${slug}</p></div></div>
    <dl class="grid grid-cols-3 gap-2 border-t pt-4 text-xs"><div><dt class="text-muted-foreground">Documents</dt><dd class="mt-0.5 font-medium">${docs}</dd></div><div><dt class="text-muted-foreground">Locales</dt><dd class="mt-0.5 font-medium">${locales}</dd></div><div><dt class="text-muted-foreground">Environments</dt><dd class="mt-0.5 font-medium">${envs}</dd></div></dl>
    <p class="text-xs text-muted-foreground">Updated ${when}</p></a>`
page('s-projects.html', 'Projects', accentStyle(V) + `
<div class="flex min-h-screen flex-col">${headerHome()}
<main class="mx-auto w-full max-w-5xl p-8">
  ${pageHead('Projects', 'Each project is one site: its own documents, environments and keys.', primaryBtn('New project'))}
  <div class="mt-6 grid grid-cols-3 gap-4">
    ${projectCard('Acme Marketing', 'acme-marketing', 'en-US, de-DE, fr-FR', 'Prod, Staging', 12, '2 minutes ago')}
    ${projectCard('Developer Docs', 'docs', 'en-US', 'Prod', 48, 'yesterday')}
    ${projectCard('Careers', 'careers', 'en-US, de-DE', 'Prod', 7, '3 days ago')}
  </div></main></div>`)

// The document editor: one bar of actions with one primary, a details column of cards.
function editorMain() {
  const field = (label, value, help = '') => `<div class="flex flex-col gap-2"><label class="text-sm font-medium">${label}</label><div class="flex min-h-9 items-center rounded-lg border px-3 text-sm">${value}</div>${help ? `<p class="text-[13px] text-muted-foreground">${help}</p>` : ''}</div>`
  const side = (title, body) => card(`<div class="border-b px-4 py-3 text-sm font-semibold">${title}</div><div class="flex flex-col gap-4 p-4">${body}</div>`)
  const tr = (tag, label, c) => `<div class="flex items-center justify-between text-sm"><span class="font-mono text-xs">${tag}</span><span class="inline-flex items-center gap-1.5 text-xs">${dot(c)}${label}</span></div>`
  return `
  <div class="sticky top-0 z-10 flex h-14 items-center gap-3 border-b bg-background/90 px-6 backdrop-blur">
    <div class="flex min-w-0 items-center gap-1.5 text-sm text-muted-foreground"><span>pages</span><span>/</span><span class="font-medium text-foreground">Home</span></div>
    <span class="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs">${dot(AMBER)}Changed since published</span>
    <button class="flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-sm"><span class="font-mono text-xs">en-US</span>${icon(I.down, 'size-3.5 text-muted-foreground')}</button>
    <div class="ml-auto flex items-center gap-1">${ghostBtn('History', I2.history)}${ghostBtn('Preview', I2.eye)}<button class="grid size-9 place-items-center rounded-lg text-muted-foreground">${icon(I2.dots)}</button>
      <span class="mx-1 h-6 w-px bg-border"></span>${outlineBtn('Save')}${primaryBtn('Publish', null)}</div>
  </div>
  <div class="grid grid-cols-[minmax(0,1fr)_320px] gap-8 p-8">
    <div class="flex flex-col gap-6">
      <div class="flex items-center justify-between"><div class="inline-flex rounded-lg bg-muted p-0.5 text-sm"><span class="rounded-md bg-background px-3 py-1 font-medium shadow-sm">Form</span><span class="px-3 py-1 text-muted-foreground">JSON</span></div><span class="text-xs text-muted-foreground">Page · component <span class="font-mono">page</span></span></div>
      ${card(`<div class="flex flex-col gap-5 p-6">${field('Title <span class="ml-1 rounded bg-muted px-1.5 py-0.5 text-[11px] font-normal text-on-muted">Required</span>', 'Home')}${field('Summary', 'Structured content, written once and published in every language.')}${field('Body', 'Updated copy for the homepage, with the new pricing link.')}</div>`)}
    </div>
    <aside class="flex flex-col gap-4">
      ${side('Translations', tr('en-US', 'Source', GREEN) + tr('de-DE', 'Needs review', AMBER) + tr('fr-FR', '<span class="text-muted-foreground">Missing</span>', 'transparent'))}
      ${side('Details', field('Title', 'Home') + '<div class="grid grid-cols-2 gap-3">' + field('Order', '0') + field('Tags', '<span class="text-muted-foreground">none</span>') + '</div>')}
      ${side('Publishing', field('Searchable', 'Inherit (on)') + field('Component', 'Inherited from folder: Page'))}
    </aside>
  </div>`
}
const treeWithOpen = tree().replace('<a class="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm bg-muted font-medium">', '<a class="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm text-foreground/90">')
cPage('s-editor.html', 'Editor', V, 'Content', leftPanel('Content', treeWithOpen), editorMain())

// Media: folders in the panel, the files as a grid.
const mediaPanel = leftPanel('Media', `<nav class="flex flex-col gap-0.5">${['All files', 'Brand', 'Campaigns', 'Team'].map((l, i) => `<a class="flex items-center gap-2 rounded-md px-2.5 py-2 text-sm ${i === 0 ? 'bg-background font-medium shadow-sm ring-1 ring-foreground/10' : 'text-foreground/80'}">${icon(I.folder, 'size-4 text-muted-foreground')}${l}</a>`).join('')}<button class="mt-2 flex items-center gap-2 rounded-md px-2.5 py-2 text-sm text-muted-foreground">${icon(I.plus, 'size-3.5')}New folder</button></nav>`)
const tile = (name, meta, bg, label = '') => `<div class="overflow-hidden rounded-xl border bg-card"><div class="grid aspect-[4/3] place-items-center" style="background:${bg}">${label}</div><div class="px-3 py-2.5"><p class="truncate text-sm font-medium">${name}</p><p class="text-xs text-muted-foreground">${meta}</p></div></div>`
cPage('s-media.html', 'Media', V, 'Media', mediaPanel, `<div class="flex flex-col gap-6 p-8">
  ${pageHead('Media', 'Files shared by every environment. 11 KB of 5 GB used.', primaryBtn('Upload files', I2.upload))}
  <div class="flex items-center gap-2"><div class="flex h-9 flex-1 items-center gap-2 rounded-lg border px-3 text-sm text-muted-foreground">${icon(I.search, 'size-3.5')}Search by name</div><div class="flex h-9 items-center gap-2 rounded-lg border px-3 text-sm">All types ${icon(I.down, 'size-3.5 text-muted-foreground')}</div></div>
  <div class="grid grid-cols-4 gap-4">${tile('photo.jpg', '10 KB · 2400 × 1350', '#c0582a')}${tile('one.png', '1 KB · 320 × 180', '#2c6db2')}${tile('logo.svg', '114 B', 'var(--muted)', '<span class="size-16 rounded-full bg-[#2c6db2]"></span>')}${tile('note.pdf', '193 B', 'var(--muted)', `<span class="flex flex-col items-center gap-1 text-xs text-muted-foreground">${icon(I.file, 'size-6')}PDF</span>`)}</div></div>`)

// Components: the full width, a table that says what each one is used for.
const compRow = (name, key, fields, inst, st) => `<tr><td class="px-4 py-3"><p class="font-medium">${name}</p><p class="font-mono text-xs text-muted-foreground">${key}</p></td><td class="px-4 py-3 text-sm">${fields}</td><td class="px-4 py-3 text-sm">${inst}</td><td class="px-4 py-3"><span class="inline-flex items-center gap-1.5 text-xs">${dot(st === 'Published' ? GREEN : AMBER)}${st}</span></td><td class="px-4 py-3 text-right text-muted-foreground">${icon(I2.dots)}</td></tr>`
cPage('s-components.html', 'Components', V, 'Components', '', `<div class="mx-auto flex max-w-6xl flex-col gap-6 p-8">
  ${pageHead('Components', 'Reusable shapes of content. An instance is a document made from one; a page component makes pages.', outlineBtn('Download types', I2.download) + primaryBtn('New component'))}
  ${card(`<table class="w-full text-sm"><thead class="border-b bg-muted/40 text-left text-xs text-muted-foreground"><tr><th class="px-4 py-2.5 font-medium">Component</th><th class="px-4 py-2.5 font-medium">Fields</th><th class="px-4 py-2.5 font-medium">Used by</th><th class="px-4 py-2.5 font-medium">Status</th><th></th></tr></thead><tbody class="divide-y">${compRow('Page', 'page · makes pages', 3, '3 pages', 'Published')}${compRow('Hero', 'hero', 3, '2 instances', 'Published')}${compRow('CTA', 'cta', 2, '<span class="text-muted-foreground">Not used yet</span>', 'Changed since published')}</tbody></table>`, 'overflow-hidden')}</div>`)

// Promote: a sentence-shaped form, from → to, then the history.
cPage('s-promote.html', 'Promote', V, 'Promote', '', `<div class="mx-auto flex max-w-5xl flex-col gap-6 p-8">
  ${pageHead('Promote', 'Compare two environments, then move the documents you choose from one into the other.')}
  ${card(`<div class="flex flex-col gap-5 p-6">
    <div class="flex items-center gap-3"><div class="flex flex-col gap-1.5"><span class="text-xs font-medium text-muted-foreground">From</span><div class="flex h-10 w-48 items-center justify-between rounded-lg border px-3 text-sm"><span class="inline-flex items-center gap-2">${dot(AMBER)}Staging</span>${icon(I.down, 'size-3.5 text-muted-foreground')}</div></div>
      <span class="mt-5 text-muted-foreground">${icon(I2.arrow, 'size-5')}</span>
      <div class="flex flex-col gap-1.5"><span class="text-xs font-medium text-muted-foreground">To</span><div class="flex h-10 w-48 items-center justify-between rounded-lg border px-3 text-sm"><span class="inline-flex items-center gap-2">${dot(GREEN)}Prod</span>${icon(I.down, 'size-3.5 text-muted-foreground')}</div></div>
      <div class="flex flex-1 flex-col gap-1.5"><span class="text-xs font-medium text-muted-foreground">Folders</span><div class="flex h-10 items-center rounded-lg border px-3 text-sm text-muted-foreground">Everything, or a folder like landing/</div></div></div>
    <div class="flex items-center justify-between border-t pt-4"><p class="text-[13px] text-muted-foreground">Locales: en-US, de-DE, fr-FR</p>${primaryBtn('Compare', null)}</div></div>`)}
  ${card(`<div class="border-b px-5 py-3 text-sm font-semibold">Recent promotions into Prod</div><div class="flex flex-col items-center gap-1 px-6 py-12 text-center"><p class="font-medium">No promotions yet</p><p class="text-sm text-muted-foreground">Promotions into Prod will be listed here.</p></div>`)}</div>`)

// Settings › Keys: the panel, then a page with its own header and a table card.
const settingsPanelAt = (active) => leftPanel('Settings', `<nav class="flex flex-col gap-0.5">${settingsNav.map((l) => `<a class="rounded-md px-2.5 py-2 text-sm ${l === active ? 'bg-background font-medium shadow-sm ring-1 ring-foreground/10' : 'text-foreground/80'}">${l}</a>`).join('')}</nav>`)
const keyRow = (name, id, kind, scopes, env) => `<tr><td class="px-4 py-3"><p class="font-medium">${name}</p><p class="font-mono text-xs text-muted-foreground">${id}</p></td><td class="px-4 py-3"><span class="rounded-md bg-muted px-1.5 py-0.5 text-xs text-on-muted">${kind}</span></td><td class="px-4 py-3 font-mono text-xs">${scopes}</td><td class="px-4 py-3 text-sm">${env}</td><td class="px-4 py-3 text-xs text-muted-foreground">Never used</td><td class="px-4 py-3 text-right"><button class="text-sm font-medium text-destructive">Revoke</button></td></tr>`
cPage('s-settings-keys.html', 'Settings · Keys', V, 'Settings', settingsPanelAt('Keys'), `<div class="mx-auto flex max-w-5xl flex-col gap-6 p-8">
  ${pageHead('Keys', 'Keys let a site or a pipeline read and write this project. To use the command line as yourself, create a personal token on your Account page.', primaryBtn('New key'))}
  ${card(`<table class="w-full text-sm"><thead class="border-b bg-muted/40 text-left text-xs text-muted-foreground"><tr><th class="px-4 py-2.5 font-medium">Key</th><th class="px-4 py-2.5 font-medium">Kind</th><th class="px-4 py-2.5 font-medium">Scopes</th><th class="px-4 py-2.5 font-medium">Environment</th><th class="px-4 py-2.5 font-medium">Last used</th><th></th></tr></thead><tbody class="divide-y">${keyRow('Website', 'qk_rWe0lmPex2', 'Delivery', 'content:read', 'Prod')}${keyRow('CI', 'qk_eTqqYmAtZr', 'CLI', 'read, write, publish', 'Every environment')}</tbody></table>`, 'overflow-hidden')}</div>`)

// Account: the same header as Projects, settings rows.
page('s-account.html', 'Account', accentStyle(V) + `
<div class="flex min-h-screen flex-col">${headerHome()}
<main class="mx-auto w-full max-w-4xl p-8">
  <div class="border-b pb-6"><h1 class="text-2xl font-semibold tracking-tight">Account</h1><p class="mt-1 text-sm text-muted-foreground">Signed in as tour@example.com.</p></div>
  <div class="grid grid-cols-[220px_minmax(0,1fr)] gap-10 py-8">
    <div><h2 class="text-sm font-semibold">Personal access tokens</h2><p class="mt-1 text-[13px] leading-relaxed text-muted-foreground">A token signs the command line in as you, with every right you hold. Give it an expiry and revoke it the moment it is loose.</p></div>
    ${card(`<div class="flex flex-col items-center gap-2 px-6 py-12 text-center"><span class="grid size-10 place-items-center rounded-full bg-muted text-on-muted">${icon(I2.key)}</span><p class="font-medium">No tokens yet</p><p class="max-w-sm text-sm text-muted-foreground">Create one when you want to work from a terminal. The CLI takes it where it takes an API key.</p><div class="mt-2">${primaryBtn('New token')}</div></div>`)}
  </div></main></div>`)
console.log('built screens')
