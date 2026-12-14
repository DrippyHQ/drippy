# Design system

How the web app looks, and where that lives in the code. The look is calm and paper-like on purpose,
so Drippy doesn't read as another dark-sidebar, rainbow-status project tool.

## Look

- **Colour:** warm paper background, ink text, and one teal accent. Status and Space colours are the
  only other hues, and they come from each workspace's own settings.
- **Type:** Bricolage Grotesque for page and task titles, Inter for everything else, Fredoka only for
  the "drippy" wordmark. The fonts are bundled from `@fontsource` packages, so a self-hosted Drippy
  makes no calls to a font CDN.
- **Logo:** the "Fill-up drop", an ink-outlined drop filled 60% with the accent
  (`apps/web/src/components/Logo.tsx`, favicon `apps/web/public/drop.svg`).
- **Status pills:** a water drop that fills by the status's category: empty for To do, half full for
  Active, full with a tick for Done (`StatusDrop` in `src/components/Icon.tsx`).
- **People:** soft tinted avatars. Client guests wear a dashed ring, so it's always clear who outside
  the team can see the work.
- **Light and dark:** both themes use the same tokens. The sidebar's theme button saves the choice in
  the browser (`drippy-theme` in `localStorage`); with no choice, Drippy follows the system setting.
  A small script in `index.html` sets the theme before the first paint so dark mode doesn't flash.
- **Phones (760px and narrower):** a top bar with a menu button opens the sidebar as a drawer over the
  page; it closes on navigation or a tap outside. Board columns take most of the screen and snap as you
  swipe, the Calendar shows the month as an agenda of days with tasks, and wide tables scroll sideways.
  `useMedia(NARROW)` in `lib/useMedia.ts` matches the same breakpoint in components.

## Working in a List

- **Quick actions (Ctrl K, Cmd K on a Mac):** a menu over any workspace page, also opened by the
  "Quick actions" button on a List. It lists what the open page offers (a List adds New task, switch
  view, Assigned to me, Show or hide closed, Import), places to go (Inbox, Space overviews, Lists) and
  tasks: type a task ID such as `ACM-12` to open it, or two or more letters of a name to search.
  Arrow keys move, Enter runs, Esc closes. A page adds its own entries with `usePageCommands` from
  `src/lib/commands.tsx`; the menu itself is `src/components/CommandPalette.tsx`.
- **Show closed:** when the List has a Closed status, the view toolbar shows a "Show closed · N" chip
  (N is the closed top-level tasks). Closed tasks, and everything under them, stay out of every view
  until it is on. Saving the view keeps the choice.
- **Subtask tree:** in List view, a task with subtasks has a ▸ button that opens them under it, at any
  depth, and "Expand all" opens every one. Turning on the "Subtasks" checkbox lists subtasks as rows of
  their own instead.
- **Drag to nest:** in manual order with no grouping, drag a row right (26px a level) to make it a
  subtask of the row above, or left to move it out a level; up and down still reorder. The row shows
  the depth it will land at while you drag. `planDrop` in `lib/viewlogic.ts` decides where it lands
  (unit tested). The task panel also has "Subtask of … · Move to top level".
- **Tags:** Space tags show as small tinted chips after a task's name and in the task panel, where
  "+ Tag" picks tags or adds a new one by typing its name. Space settings rename, recolour and delete
  them; views filter by Tag.
- **Bulk select:** each row has a checkbox (the header one selects every shown task). While tasks are
  selected a bar at the bottom sets a status, assigns them to you, sets a due date or deletes them.
  The whole selection goes in one request (`POST /tasks/bulk`, `/tasks/bulk-delete`); the server still
  checks each task, so required fields and rights apply, and the bar lists the tasks it refused.
- **Time column:** with Time tracking or Time estimates on, List view shows logged time over the
  estimate (`1h 20m / 3h`), red once logged time passes the estimate. Required custom fields have a
  `*` in their column heading.
- **Empty states:** an empty List offers New task and Import; a view whose filters (or hidden closed
  tasks) leave nothing to show says why and offers Clear filters or Show closed tasks.

## Tokens

Every colour in `apps/web/src/styles.css` is a CSS custom property on `:root`, and
`:root[data-theme='dark']` swaps the whole set. Use the tokens, never a raw colour, so both themes
keep working.

| Token | Light | Dark | Used for |
| --- | --- | --- | --- |
| `--paper` | `#F6F5F1` | `#0E151B` | Page and sidebar background |
| `--surface` | `#FFFFFF` | `#151E26` | Cards, tables, menus, the task panel |
| `--surface-2` | `#F0EFEA` | `#1D2832` | Hover, board columns, quiet fills |
| `--ink` / `--ink-2` / `--ink-3` | `#17212B` / `#46505C` / `#626A75` | `#E7EDF1` / `#B7C2CC` / `#95A2AE` | Text, from strongest to quietest |
| `--line` / `--line-strong` | `#E4E2DB` / `#CFCCC3` | `#26323D` / `#3A4855` | Borders; inputs use the stronger one |
| `--accent` | `#0E7C7B` | `#3CC4BF` | Primary buttons, focus rings, the logo fill |
| `--accent-soft` / `--accent-ink` | `#E1F1EF` / `#09605F` | `#113A3A` / `#7FDCD8` | Selected nav, chips, links |
| `--danger` | `#B42318` | `#F97066` | Destructive actions, overdue dates |

Fonts are `--font-title`, `--font-body` and `--font-brand`. Shell icons are small stroke SVGs in
`src/components/Icon.tsx`; add one there rather than using an emoji or a text glyph.

The clickable prototype the app follows is the "Drippy UI and design system" canvas in the project's
Claude workspace.
