import type { Conversation, ConversationStatus } from "@/types";

export const INBOX_FILTERS = [
  "all",
  "unread",
  "waiting",
  "needs_staff",
  "staff",
  "unassigned",
  "expiring",
  "open",
  "pending",
  "closed",
] as const;

export type InboxFilter = (typeof INBOX_FILTERS)[number];

const WINDOW_MS = 24 * 60 * 60 * 1000;
const EXPIRING_WITHIN_MS = 2 * 60 * 60 * 1000;

export function parseInboxFilter(raw: string | null | undefined): InboxFilter {
  return (INBOX_FILTERS as readonly string[]).includes(raw ?? "")
    ? (raw as InboxFilter)
    : "all";
}

export function isAwaitingReply(c: Conversation): boolean {
  if (c.status === "closed" || !c.last_inbound_at) return false;
  if (!c.last_reply_at) return true;
  return new Date(c.last_reply_at).getTime() < new Date(c.last_inbound_at).getTime();
}

/** The AI handed it over and nobody has replied, closed it or given it back yet. */
export function needsStaff(c: Conversation): boolean {
  return c.status !== "closed" && c.handling_mode === "HUMAN" && Boolean(c.handoff_reason);
}

export function isWindowClosing(c: Conversation, now: number): boolean {
  if (!isAwaitingReply(c) || !c.last_inbound_at) return false;
  const closesAt = new Date(c.last_inbound_at).getTime() + WINDOW_MS;
  return closesAt > now && closesAt - now <= EXPIRING_WITHIN_MS;
}

// Lists that ask "who has waited longest" go oldest first.
const OLDEST_FIRST: ReadonlySet<InboxFilter> = new Set(["waiting", "needs_staff", "expiring"]);

/** The time a filter sorts and pages by; the same rule as public.inbox_sort_at (migration 135). */
export function inboxSortAt(c: Conversation, filter: InboxFilter): string {
  return (OLDEST_FIRST.has(filter) ? c.last_inbound_at : c.last_message_at) ?? c.created_at;
}

/** The order the database pages in, so rows added or moved by realtime land where a reload would put them. */
export function sortInbox(conversations: Conversation[], filter: InboxFilter): Conversation[] {
  const direction = OLDEST_FIRST.has(filter) ? 1 : -1;
  return [...conversations].sort((a, b) =>
    direction * (Date.parse(inboxSortAt(a, filter)) - Date.parse(inboxSortAt(b, filter))
      || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)));
}

function byOldestInbound(a: Conversation, b: Conversation): number {
  return (a.last_inbound_at ?? "").localeCompare(b.last_inbound_at ?? "");
}

export function applyInboxFilter(
  conversations: Conversation[],
  filter: InboxFilter,
  now: number,
  // WAHA chats have no 24-hour reply window.
  wahaContacts: ReadonlySet<string> = new Set(),
): Conversation[] {
  switch (filter) {
    case "all":
      return conversations;
    case "unread":
      return conversations.filter((c) => c.unread_count > 0);
    case "waiting":
      return conversations.filter(isAwaitingReply).sort(byOldestInbound);
    case "needs_staff":
      return conversations.filter(needsStaff).sort(byOldestInbound);
    case "staff":
      return conversations.filter((c) => c.status !== "closed" && c.handling_mode === "HUMAN");
    case "expiring":
      return conversations
        .filter((c) => isWindowClosing(c, now) && !wahaContacts.has(c.contact_id))
        .sort(byOldestInbound);
    case "unassigned":
      return conversations.filter((c) => c.status === "open" && !c.assigned_agent_id);
    default:
      return conversations.filter((c) => c.status === (filter as ConversationStatus));
  }
}
