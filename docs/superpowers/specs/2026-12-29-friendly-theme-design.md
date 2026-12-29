# Friendly theme: softer lines, calmer colors

Status: approved by the user in chat, 2026-12-29.

## Intent
Make the ERP look better and feel friendly for the people who use it every day. Printed documents keep their current look.

## Goals
- Page background is a light green-tinted white. Cards are white with thin, pale lines and a soft shadow. Only fields people fill in keep a clear outline.
- Green marks primary buttons and the selected item. Amber, red and blue mark status only.
- Alert bars have a pale background and dark text.
- Summary cards are white on every page. Only the icon has color.
- The sidebar is a soft dark green instead of near-black. It starts open and can be folded (this already worked).
- On-screen text is never smaller than 12px. Dates are Thai dates.
- Dark mode matches.

## Non-goals
No change to the database, calculations, button positions, columns or features. No change to printed documents. No new dependency.

## Approaches
1. Change the shared tokens and shared components, then fix pages that bypass them. Picked: one edit reaches almost every page.
2. Restyle page by page. Rejected: slow, and pages drift apart.
3. Adopt a new component library. Rejected: new dependency and a high risk of breaking pages.

## How
- `src/index.css` holds the color, line and sidebar tokens. Fields override `--line-*` on themselves, so focus and error borders still work. The rules apply on screen only.
- `tailwind.config.js` holds the soft `shadow-sm`.
- `AlertBanner` tones: amber for work that waits, rose for a problem, sky for information.

## Phases
1. Tokens, sidebar, `AlertBanner`, `StatCards`, main dashboard, expense dashboard, HR page. The user reviews this on screen.
2. The other pages: text under 12px, tinted summary cards, hard-coded colors, ISO dates.
