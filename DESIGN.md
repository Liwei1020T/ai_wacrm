# Design System: Art Sport CRM

Source of truth for UI work. Tokens live in `src/app/globals.css` and `src/lib/themes.ts`; change them there and update this file.

## 1. Visual Theme & Atmosphere

A compact operations console for academy staff who answer parents, book trials and manage classes all day. Light only (owner decision 2026-12-10; there is no dark mode). Density is high (tables, filters, inline forms), variance low (predictable left rail plus content), motion restrained (state feedback only).

## 2. Color Palette & Roles

One theme, **Court** (`data-theme="court"`); there is no accent picker. Neutrals are tinted toward court green.

- **Court Green** (`oklch(0.54 0.14 152)`, #078543) — the only accent: primary buttons, active navigation, focus rings, "yes" status dots. White text on it is 4.7:1 (WCAG AA).
- **Court Green Hover** (`oklch(0.6 0.14 152)`) — hovered primary buttons.
- **Court Soft** (accent at 11% / 20%) — active navigation fill, confirmed and working status badges.
- **Charts:** the series that matters in `court` (the accent), anything beside it in `quiet` (foreground at 20%); see `src/components/tremor/chart-colors.ts`.
- **Canvas** (`oklch(0.972 0.005 160)`, soft grey-green) — page background. Cards, popovers, inputs and the sidebar are white, so surfaces separate without heavy borders.
- **Border / Input** (`oklch(0.9 0.006 160)` / `oklch(0.87 0.007 160)`) — dividers and field outlines.
- **Status text** on white uses the 700 shade of its hue (red, amber, emerald…); the 300/400 shades were for the retired dark theme.
- **Muted Ink** (`--muted-foreground`) — labels, metadata, empty states.
- **Destructive** (`--destructive`) — failed sends, no-shows, cancellations needing action, counts above zero in alert tiles.

Colour in the chrome means something: only late or broken items (a reply over target, failed sends) are red; section and card icons use the muted text colour.

## 3. Typography Rules

- **Sans:** Geist for all UI text. **Mono:** Geist Mono for booking references and codes.
- Numbers in tables and tiles use `tabular-nums`, right-aligned for amounts and counts.
- Money is formatted with `Intl.NumberFormat('en-MY', { currency: 'MYR' })` → `RM 160.00`. Times in Asia/Kuala_Lumpur.
- Section labels: 11px uppercase, tracking-wide, muted. No serif fonts.

## 4. Component Stylings

- **Buttons:** shadcn `Button`. Flat, no glow; 1px press on active; explicit transitions (never `transition-all`). Async actions use `ActionButton` (`src/components/academy/action-button.tsx`): disabled while running, spinner, no double submit.
- **Tables:** bordered container, sortable headers (`aria-sort`), row count beside the filter, skeleton rows while loading, dashed empty state that says what is missing.
- **Status:** outline badges, tone by meaning (accent = confirmed/working/sent, muted = cancelled/skipped, destructive = failed/unknown/no-show).
- **Inputs:** `FIELD_CLASS` (white field, `border-input`); label above, `focus-visible` ring in accent; phone fields `type="tel"`, no spellcheck.
- **Feedback:** `sonner` toasts for success and server errors; destructive or risky actions (WAHA Stop, record removal, resending an UNKNOWN notice) confirm first.

## 5. Layout Principles

- Academy: left rail of grouped sections (Catalogue, Timetable, Families, Operations) on ≥1024px; below that a horizontal strip that scrolls the current section into view. Section state is in the URL (`?tab=`).
- Sidebar (≥1024px) collapses to a 64px icon rail with a single icon button at the right of the logo row (it replaces the logo while collapsed); labels move to right-side tooltips on hover and keyboard focus; unread badges stay on the icon; the choice is stored per browser. Phones keep the slide-in drawer.
- Wide tables scroll horizontally inside their container, never the page.
- Touch targets at least 40px tall on phones.
- On phones, keep Trial workbench filters in one horizontally scrollable row with fading edges.

## 6. Motion

- Colour and press transitions around 150ms. Skeleton pulse and spinners use `motion-safe:` so reduced-motion users see static states. No decorative loops.

## 7. Anti-patterns (never)

- Uppercase tracked labels and badges (group labels, Beta, role chips are sentence-case quiet text).
- Looping `animate-ping` on states that are not live activity; skeletons pulse only under `motion-safe:`.
- Greeting headlines; the dashboard title is the Kuala Lumpur date.
- Page titles heavier than `font-semibold`.

- Purple/neon accents, glows, gradient text.
- Coloured role chips, sparkles for AI, decorative wallpaper, sparklines inside stat cards.
- Emojis as icons (use lucide icons with `aria-hidden`).
- Invented business data, metrics or prices in UI, seeds or copy.
- `outline-none` without a `focus-visible` replacement; `transition-all`.
- Silent failures: every failed request shows the server's message.

## Brand and signature (unslop pass, 2026-12-10)

- **Mark:** the Art Sport Badminton logo (owner request 2026-12-11). Sign-in pages: the full logo, centred (`public/art-sport-logo.png`). Sidebar: the "AS" mark without the lettering (`public/art-sport-mark.png`). Browser tab: the same mark on a white rounded tile (`src/app/icon.png`). Name: "Art Sport CRM".
- **Moment:** the Dashboard reply queue. Wait times are set in Geist Mono with tabular figures and coloured only when over target.
- **Signature:** a class session is always written "time · venue · class".
- **Page titles:** the header carries the page `<h1>`; pages start with one line of description, never a second title.
- **Account footer:** one row, name (or email) and the role as plain muted text.
