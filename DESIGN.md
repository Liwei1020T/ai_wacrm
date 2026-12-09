# Design System: Art Sport CRM

Source of truth for UI work. Tokens live in `src/app/globals.css` and `src/lib/themes.ts`; change them there and update this file.

## 1. Visual Theme & Atmosphere

A compact operations console for academy staff who answer parents, book trials and manage classes all day. Dark by default, light available. Density is high (tables, filters, inline forms), variance low (predictable left rail plus content), motion restrained (state feedback only).

## 2. Color Palette & Roles

Default theme **Court** (`data-theme="court"`), neutrals tinted toward court green (hue 175).

- **Court Green** (`oklch(0.54 0.14 152)`, #078543) — the only accent: primary buttons, active navigation, focus rings, "yes" status dots. White text on it is 4.7:1 (WCAG AA).
- **Court Green Hover** (`oklch(0.6 0.14 152)`) — hovered primary buttons.
- **Court Soft** (accent at 14% / 24%) — active navigation fill, confirmed and working status badges.
- **Shuttle Lime** (`oklch(0.82 0.17 125)`) — second chart series only, never for controls.
- **Canvas** (dark `oklch(0.13 0.01 175)`, light `oklch(0.99 0.002 175)`) — page background.
- **Muted Ink** (`--muted-foreground`) — labels, metadata, empty states.
- **Destructive** (`--destructive`) — failed sends, no-shows, cancellations needing action, counts above zero in alert tiles.

Other accents (Violet, Emerald, Cobalt, Amber, Rose) remain user-selectable in Settings → Appearance.

## 3. Typography Rules

- **Sans:** Geist for all UI text. **Mono:** Geist Mono for booking references and codes.
- Numbers in tables and tiles use `tabular-nums`, right-aligned for amounts and counts.
- Money is formatted with `Intl.NumberFormat('en-MY', { currency: 'MYR' })` → `RM 160.00`. Times in Asia/Kuala_Lumpur.
- Section labels: 11px uppercase, tracking-wide, muted. No serif fonts.

## 4. Component Stylings

- **Buttons:** shadcn `Button`. Flat, no glow; 1px press on active; explicit transitions (never `transition-all`). Async actions use `ActionButton` (`src/components/academy/action-button.tsx`): disabled while running, spinner, no double submit.
- **Tables:** bordered container, sortable headers (`aria-sort`), row count beside the filter, skeleton rows while loading, dashed empty state that says what is missing.
- **Status:** outline badges, tone by meaning (accent = confirmed/working/sent, muted = cancelled/skipped, destructive = failed/unknown/no-show).
- **Inputs:** `FIELD_CLASS`; label above, `focus-visible` ring in accent; phone fields `type="tel"`, no spellcheck.
- **Feedback:** `sonner` toasts for success and server errors; destructive or risky actions (WAHA Stop, record removal, resending an UNKNOWN notice) confirm first.

## 5. Layout Principles

- Academy: left rail of grouped sections (Catalogue, Timetable, Families, Operations) on ≥768px; on phones a horizontal strip that scrolls the current section into view. Section state is in the URL (`?tab=`).
- Sidebar (≥1024px) collapses to a 64px icon rail; labels move to right-side tooltips on hover and keyboard focus; unread badges stay on the icon; the choice is stored per browser. Phones keep the slide-in drawer.
- Wide tables scroll horizontally inside their container, never the page.
- Touch targets at least 40px tall on phones.

## 6. Motion

- Colour and press transitions around 150ms. Skeleton pulse and spinners use `motion-safe:` so reduced-motion users see static states. No decorative loops.

## 7. Anti-patterns (never)

- Uppercase tracked labels and badges (group labels, Beta, role chips are sentence-case quiet text).
- Looping `animate-ping` on states that are not live activity; skeletons pulse only under `motion-safe:`.
- Greeting headlines; the dashboard title is the Kuala Lumpur date.
- Page titles heavier than `font-semibold`.

- Purple/neon accents, glows, gradient text.
- Emojis as icons (use lucide icons with `aria-hidden`).
- Invented business data, metrics or prices in UI, seeds or copy.
- `outline-none` without a `focus-visible` replacement; `transition-all`.
- Silent failures: every failed request shows the server's message.
