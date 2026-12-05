# dsh-phalanx admin UI design

Updated: 2026-11-15. Applies to the admin app in `admin-ui/src` and the server-rendered
entry pages in `src/inbound` (sign in, account chooser, first-run setup, recovery).

Phalanx surfaces inside native DSH follow the separate
[DSH integration design](../docs/dsh-ui/DESIGN.md), using DSH primitives and theme tokens.
(user-confirmed)

## Direction
A quiet operations console: white panels on a light gray page, one accent blue for
selection and primary actions, compact type. Closer to a well-kept settings app than a
marketing site. (inferred)

## Brand assets (keep)
- Stacked-layers mark (`brand` in `admin-ui/src/CommunityIcon.tsx`), used only for the logo. (user-confirmed)
- Accent blue `--accent` and the dark brand panel `--brand-panel` on entry pages. (inferred)

## Semantic roles
Tokens live in `src/domain/platform-theme.ts`; admin-only tokens in `admin-ui/src/community.css`.
- `--accent`: primary buttons, current nav item, selected list row, focus. Never decorative fills. (inferred)
- `--surface` / `--background`: panels and cards are surface; the page behind them is background. (inferred)
- `--default`: tab tracks, segmented controls, hover fills. Do not repaint it to change cards or buttons; it also drives tabs. (user-confirmed)
- `--admin-light-border`: card and secondary-button borders in the light theme, softer than `--border`. (user-confirmed)
- `--admin-card-tint`: the faint blue gradient on library cards, light theme only. (user-confirmed)
- `--success-ink` / `--warning-ink` / `--danger-ink`: status text on light backgrounds. (inferred)
- Type: topbar page name 14px, page h1 18px, panel title 15px, body 13–14px, meta 12px. (user-confirmed)
- Shape: radii derive from `--radius`; panels `* 3`, cards `* 2.5`, rows `* 2`. (inferred)

## Layout
- Sidebar 230px (216px below 1080px). Content fills the window; no max width. (user-confirmed)
- Topbar and content share one horizontal inset; topbar title, h1, tabs and panels start on the same left edge. (user-confirmed)
- Page heading: h1 + one muted line on the left, at most two actions on the right, vertically centered, 32px buttons. (user-confirmed)
- Stacked sections inside a tab are separated by a 16px gap, never touching. (user-confirmed)

## Light theme surfaces (user-confirmed)
- Cards and `secondary`/`tertiary` buttons: white with a soft gray border, not gray fills.
- Library cards add a faint top-left blue gradient and a light shadow; hover deepens both slightly.
- Dark theme keeps its current filled surfaces.

## Available components
Use these before writing new markup.
- Page shell: `.page-heading`, then `.panel.plugin-library-panel` with `.panel-filter-header`
  (title + count, one-line description, filter on the right) and `.panel-footer.plugin-library-note` for the policy note.
- Library cards: `.library-compact-grid` > `.plugin-library-card`. Title row, `.plugin-summary-meta`
  ("source · version"), two-line description, footer with status chips left and one or two 26px actions right.
  The whole card opens details through `.plugin-details-action`. Warnings are `.plugin-card-error` text plus a chip, never a message box.
- Workspace tabs: `.skill-library-tabs.library-workspace-tabs`.
- Drawers: [`admin-ui/src/CommunityDialog.tsx`](src/CommunityDialog.tsx) with `drawer`; body is
  `.plugin-settings-panel` > `.plugin-detail-section`. The header shows the title once; no eyebrow, no repeated identity.
- Catalog install drawers and installed plugin and skill drawers use 17px drawer titles, 15px section headings,
  a 12px section gap, 12px vertical section padding, and an 8px gap inside sections.
  In the skill contents tab, keep publication, the file list, and the file contents as separate sections on that same grid.
- Catalog install drawers show the installation status beside Source. Keep task logs in their own disclosure.
  Keep replacement and conflict notices in the affected section with a warning chip and plain text.
  Put shared dependencies inside the install plan and keep backend options under their slot heading.
  Show repository, package, or service documentation links and catalog facts directly in the Source section.
  Align source links with the other fact values in the same column.
  In the install plan, put a muted, verified software or dependency version after the item name when available.
- Installed catalog service backends stay editable under Access settings for plugins and Platform execution for skills.
  In Platform execution, use sibling sections for status, service backends, execution rules, preparation when present, and trial execution.
  Show catalog-managed commands as read-only text and secret credentials by saved status. Keep the editable controls for manual skill definitions.
- Keep internal entry versions out of cards, details, install and update confirmation, on-screen task logs, and adopted library sources across all three galleries. Show trusted software and runtime dependency versions. When a skill or MCP entry has no single software version, show the actual configuration or dependency changes.
- Label the installed library version and the online catalog target independently. Show an unknown installed version when the library has no version. Show an unknown target when the online catalog cannot establish it.
- Catalog card metadata stays on one line. Skill and MCP cards show the source. Plugin cards show the
  source and labeled package versions, with the installed library version separate from the catalog target.
  Put the full values in the details when the card truncates them. The Source section uses short labels
  and separate rows for the plugin package and pinned runtime dependencies. Let names and commits wrap.
- Bordered section with optional action: [`admin-ui/src/CommunityGrantSection.tsx`](src/CommunityGrantSection.tsx).
- Publication: [`admin-ui/src/CommunityPublicationSection.tsx`](src/CommunityPublicationSection.tsx)
  presents the first detail section and shared list status for plugins, skills, packs
  and MCP services. Each resource owns its impact confirmation and mutation. Publication
  and availability remain separate; MCP required-service policy uses a separate Use rules section.
  Keep the status and action in the heading row. Put the current consequence on one line and any disabled reason next to the action.
- The skill, plugin and MCP galleries share a full-width search field. Below it, show single-select tag buttons before the cards. Start with **All entries**, then show the current gallery's tags in the order they first appear on its entries, and end with **Unclassified**. Mark the selected button as pressed and let whole buttons wrap on narrow screens. Hide the group if the gallery has no assigned tags. If a selected tag disappears, restore **All entries**. Keep the search text when changing tags, keep the selected tag when editing the search, and offer **Clear filters** when the combination has no matches.
- Use existing catalog error banners for unreachable or rejected sources. Show a distinct empty state when a verified catalog supplies no entries for the current gallery. Show the unavailable target status beside the saved MCP service.
- MCP display fields share `McpDisplayFields`; localized catalog defaults remain separate from administrator overrides. Cards use the display title and retain a secondary technical identifier. (user-confirmed)
- Grants: [`admin-ui/src/CommunityGrantList.tsx`](src/CommunityGrantList.tsx), a granted list plus an "Add" picker.
- Dependency choice: [`admin-ui/src/CommunityDependencyPicker.tsx`](src/CommunityDependencyPicker.tsx), title-only checkboxes.
- Fields: [`admin-ui/src/CommunityField.tsx`](src/CommunityField.tsx) and [`admin-ui/src/CommunitySelect.tsx`](src/CommunitySelect.tsx) with the default variant.
- Icons: [`admin-ui/src/CommunityIcon.tsx`](src/CommunityIcon.tsx); nav icons are mapped once in `navIcons` in `admin-ui/src/CommunityAdminApp.tsx`.
- Entry pages: [`src/inbound/platform-entry-controls.ts`](../src/inbound/platform-entry-controls.ts) for the top-right appearance and language controls; [`src/inbound/platform-login-style.ts`](../src/inbound/platform-login-style.ts) for the two-column layout.

## Sample pages
Values and structure follow these files.
- Plugin library: `admin-ui/src/CommunityPluginsPage.tsx` (cards, drawer opening on Basic settings).
- Group details: `admin-ui/src/CommunityGroupDetails.tsx` (drawer sections, grant lists).
- Models: `admin-ui/src/CommunityModelsPanel.tsx` (selected provider row: accent tint, inset bar).
- System settings: `admin-ui/src/CommunitySystemSettingsPage.tsx` (four tabs, aligned update card).
- Entry pages: `src/inbound/community-account-pages.ts`.

## User choices (2026-11-06, user-confirmed)
- Lists of selectable rows read like the sidebar: plain rows; the selected row gets an accent tint and a 3px left bar.
- Sidebar actions (switch account, open DSH) are icon + text rows, not buttons; user info sits last; "Open {name}'s DSH" opens a new tab.
- No count bubbles in navigation or tabs.
- The top bar does not repeat the signed-in user.
- Every nav item has its own icon.
- Usage records: one filter row plus "More filters"; summaries show the top 5.
- Plugin details open on Basic settings.
- Small facts such as versions are a muted line, not gray tiles.

## Don't
- Global element rules (`input`, `button`, `:focus-visible`) outside a layer. Customize through tokens or BEM classes.
- `variant="secondary"` on fields; it paints gray fills that clash with white panels.
- Native `<select>` in the admin app; use `CommunitySelect`.
- `CommunityMessage` boxes inside compact cards.
- Gray filled blocks for short facts, or repeating the drawer title as an eyebrow.

## Platform credential controls / 平台凭据控件

Place **Platform credentials** between runtime dependencies and model management in the administrator navigation. The picker in model, search, plugin, MCP and delegated skill forms shows the credential name and masks its value. Show the last four characters only for values longer than four characters. Search matches names and notes. Creating a credential in the picker selects it for the current slot. Offer inline entry and the applicable keep or clear action. Show reference locations before rotation or deletion, including pending MCP configurations.

管理端一级导航将「平台凭据」放在运行依赖与模型管理之间。模型、搜索、插件、MCP 和技能代执行表单使用相同的选择器，显示名称并遮蔽凭据值，仅在值超过四个字符时显示末四位，可按名称和备注过滤。就地新建后为当前槽位选中新凭据。表单提供内联填写和适用的保留或清除操作。轮换与删除前显示引用位置，包括 MCP 更新候选。
