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
