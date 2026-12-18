# ALPARTA design system for auto shops (STO)

Files: `tokens.css` (variables, light and dark theme), `components.css` (components), `icons.js` (SVG icon set), `img/*.webp` (illustrations).
All files are served as `/sto/design/tokens.css`, `/sto/design/components.css`, `/sto/design/icons.svg`, `/sto/design/img/<name>.webp`. The cabinet shell (`ctx.shell`) includes them itself; for your own pages outside the shell use `ctx.DS_HEAD()` + `ctx.THEME_JS` in `<head>` and `ctx.ICONS.sprite()` at the start of `<body>`.

## Rules
1. No custom colors, shadows or fonts in modules: only `var(--...)` variables. The dark theme is enabled with the `data-theme="dark"` attribute on `<html>` (toggle in the cabinet header).
2. No emoji icons. SVG only: `ctx.icon('name')` on the server or `<svg class="i"><use href="#i-name"/></svg>` in markup and JS (the sprite is already inserted by the shell).
3. Module CSS (`crm.css`, `wo.css`, etc.) contains only what `components.css` lacks (booking grid, kanban, checklists). The old variables `--navy --blue --blue2 --sky --ink --muted --line --bg --ok --warn --danger --grad` remain as aliases.
4. Always check three widths: 1440, 820, 390. The page must not scroll horizontally (wide tables only inside `.tw`).

## Tokens
Brand colors `--blue #0a5bd8`, `--sky #18b0f5`, `--navy #0a1a3f`, accent `--accent #eb6834`. Surfaces `--bg --surface --surface2 --surface3`, text `--ink --ink2 --muted --faint`, lines `--line --line2`.
Semantic: `--ok --warn --danger --info --violet --cyan` and `-bg -bd -ink` for each. Font `--font` (Manrope), sizes `--fs-xs..--fs-3xl`, spacing `--s1..--s8` (4px), radii `--r-sm/md/lg/xl/pill`, shadows `--sh1..--sh3`, `--sh-blue`. Chart colors `--c1..--c5`.

## Components (classes)
- Buttons: `.btn` (primary), `.btn.ghost`, `.btn.outline`, `.btn.warm` (orange), `.btn.danger`, `.btn.ok`; sizes `.sm`, `.lg`, `.block`.
- Fields: `input select textarea label`, `.row` (field grid), `.hint`, `.field-err`.
- Cards: `.card` (spacing between cards is automatic), `.grid` (card grid), `a.mod` (link card with `.ico-box`), `.hero`.
- Icon in a tile: `<span class="ico-box [ok|warn|violet|cyan|accent]">` + svg.
- Badges: `.bd` + color `.ok .warn .danger .info .violet .cyan .neutral` (+ `.dot`). Ready-made statuses:
  work orders `st-request st-accepted st-diagnostics st-approval st-in_work st-ready st-issued st-cancelled`;
  leads `st-new st-work st-booked st-order st-closed st-lost`;
  payment `st-paid st-partial st-unpaid`; part rows `st-reserve st-toorder st-ordered st-arrived`;
  booking `st-planned st-started st-done st-noshow`. Example: `<span class="bd st-in_work">In work</span>`.
- Tables: a plain `<table>` inside `<div class="tw">`.
- Tabs: `.tabs` (with `a`/`button`, active `.on`), switch `.seg`.
- Messages: `div.ok`, `div.err`, `.note`, `.warnbox`, `.plaque` (a banner with an icon, e.g. "test mode").
- Modal: `.modal-bg.open > .modal` (+ `.acts`). Toasts: `stoToast('Done','ok'|'err')` (available on pages inside the shell).
- Empty states: `.empty > img + h3 + p + button`; images `empty-orders empty-stock empty-clients empty-requests empty-cams empty-book empty-search`.
- Skeletons: `.sk` (`.sk.h`, `.sk.t`, `.sk.b`), spinner `.spin`.
- Dashboard: `.kpis > a.kpi`, `.bars` (columns), `.load` (load bars), `.list-li` (list row), `.dgrid` (two columns), `.dash-hero`.
- Access / "not connected" screens: `ctx.gate(req, res, {title, text, img, actions, status})`.

## Icons (name -> meaning)
home search calendar clipboard box inbox download upload truck refresh grid wallet phone chat camera bot settings users user tag factory key logout sun moon plus minus edit trash check checkc x chevr chevd chevl arrowr arrowl menu more bell car wrench clock alert info lock filter print link ruble chart trend eye star shield receipt video mic doc cart pin copy send list timer gauge layers sparkle dollar.
Menu sections: pick=search, crm=calendar, wo=clipboard, stock=box, income=download, orders=truck, auto=refresh, book=grid, acc=wallet, team=phone, assist=chat, cams=camera, bot=bot, admin=settings.

## Shell
`ctx.shell(req, {title, body, active, head})`: header (logo, shop name, search, "Parts selection", theme, profile), left menu by groups, bottom menu on phones (5 items + "More"), `#tariff`. The menu is built by `ctx.navItems(sto)`.
