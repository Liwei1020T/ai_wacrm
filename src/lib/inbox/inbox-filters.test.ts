import { describe, expect, it } from "vitest";
import type { Conversation } from "@/types";
import {
  applyInboxFilter,
  inboxSortAt,
  sortInbox,
  isAwaitingReply,
  isWindowClosing,
  parseInboxFilter,
} from "./inbox-filters";

const NOW = Date.parse("2026-10-16T12:00:00Z");
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

function conv(id: string, patch: Partial<Conversation> = {}): Conversation {
  return {
    id,
    user_id: "u",
    contact_id: `c-${id}`,
    status: "open",
    unread_count: 0,
    created_at: ago(2000),
    updated_at: ago(1),
    ...patch,
  };
}

describe("parseInboxFilter", () => {
  it("accepts every known filter and falls back to all", () => {
    expect(parseInboxFilter("waiting")).toBe("waiting");
    expect(parseInboxFilter("expiring")).toBe("expiring");
    expect(parseInboxFilter("bogus")).toBe("all");
    expect(parseInboxFilter(null)).toBe("all");
  });
});

describe("isAwaitingReply", () => {
  it("is true when the customer spoke last", () => {
    expect(isAwaitingReply(conv("a", { last_inbound_at: ago(10) }))).toBe(true);
    expect(isAwaitingReply(conv("b", { last_inbound_at: ago(10), last_reply_at: ago(20) }))).toBe(true);
  });

  it("is false once someone replied, or the chat is closed", () => {
    expect(isAwaitingReply(conv("a", { last_inbound_at: ago(20), last_reply_at: ago(10) }))).toBe(false);
    expect(isAwaitingReply(conv("b", { status: "closed", last_inbound_at: ago(10) }))).toBe(false);
    expect(isAwaitingReply(conv("c"))).toBe(false);
  });

  it("does not use unread_count, which resets when anyone opens the chat", () => {
    expect(isAwaitingReply(conv("a", { unread_count: 3 }))).toBe(false);
    expect(isAwaitingReply(conv("b", { unread_count: 0, last_inbound_at: ago(5) }))).toBe(true);
  });
});

describe("isWindowClosing", () => {
  it("flags waiting chats whose 24 h window ends within 2 h", () => {
    expect(isWindowClosing(conv("a", { last_inbound_at: ago(23 * 60) }), NOW)).toBe(true);
    expect(isWindowClosing(conv("b", { last_inbound_at: ago(20 * 60) }), NOW)).toBe(false);
    expect(isWindowClosing(conv("c", { last_inbound_at: ago(25 * 60) }), NOW)).toBe(false);
  });

  it("ignores chats that already got a reply", () => {
    expect(
      isWindowClosing(conv("a", { last_inbound_at: ago(23 * 60), last_reply_at: ago(60) }), NOW),
    ).toBe(false);
  });
});

describe("applyInboxFilter", () => {
  const list = [
    conv("recent", { last_inbound_at: ago(5) }),
    conv("old", { last_inbound_at: ago(90), assigned_agent_id: "agent-1" }),
    conv("answered", { last_inbound_at: ago(60), last_reply_at: ago(30) }),
    conv("pending", { status: "pending", assigned_agent_id: "agent-1" }),
    conv("unread", { unread_count: 2, assigned_agent_id: "agent-1" }),
  ];

  it("lists waiting chats oldest first", () => {
    expect(applyInboxFilter(list, "waiting", NOW).map((c) => c.id)).toEqual(["old", "recent"]);
  });

  it("lists open chats nobody is assigned to", () => {
    expect(applyInboxFilter(list, "unassigned", NOW).map((c) => c.id)).toEqual(["recent", "answered"]);
  });

  it("keeps the existing unread and status filters", () => {
    expect(applyInboxFilter(list, "unread", NOW).map((c) => c.id)).toEqual(["unread"]);
    expect(applyInboxFilter(list, "pending", NOW).map((c) => c.id)).toEqual(["pending"]);
    expect(applyInboxFilter(list, "all", NOW)).toBe(list);
  });

  it("does not reorder the caller's array", () => {
    const before = list.map((c) => c.id);
    applyInboxFilter(list, "waiting", NOW);
    expect(list.map((c) => c.id)).toEqual(before);
  });
});

describe("staff filter", () => {
  it("lists open chats a person is handling, not AI or closed ones", () => {
    const list = [
      conv("human", { handling_mode: "HUMAN" }),
      conv("ai", { handling_mode: "AI" }),
      conv("done", { handling_mode: "HUMAN", status: "closed" }),
    ];
    expect(applyInboxFilter(list, "staff", NOW).map((c) => c.id)).toEqual(["human"]);
  });
});

describe("needs staff and WAHA", () => {
  it("lists only open chats the AI handed over", () => {
    const list = [
      conv("handed", { handling_mode: "HUMAN", handoff_reason: "AGENT_REQUEST" }),
      conv("taken", { handling_mode: "HUMAN", handoff_reason: null }),
      conv("closed", { handling_mode: "HUMAN", handoff_reason: "AGENT_REQUEST", status: "closed" }),
    ];
    expect(applyInboxFilter(list, "needs_staff", NOW).map((c) => c.id)).toEqual(["handed"]);
  });

  it("leaves WAHA chats out of the 24-hour filter", () => {
    const closing = new Date(NOW - 23 * 60 * 60 * 1000).toISOString();
    const list = ["meta", "waha"].map((id) => conv(id, { contact_id: id, last_inbound_at: closing }));
    expect(applyInboxFilter(list, "expiring", NOW, new Set(["waha"])).map((c) => c.id)).toEqual(["meta"]);
  });
});

describe("sortInbox", () => {
  const row = (id: string, last_message_at: string | null, last_inbound_at: string | null) =>
    ({ id, created_at: "2026-01-01T00:00:00Z", last_message_at, last_inbound_at } as Conversation);
  const rows = [row("b", "2026-12-15T10:00:00Z", "2026-12-15T08:00:00Z"), row("a", "2026-12-15T10:00:00+00:00", "2026-12-15T09:00:00Z"), row("c", null, null)];

  it("puts newest activity first, ties by id descending, like the database", () => {
    expect(sortInbox(rows, "all").map((c) => c.id)).toEqual(["b", "a", "c"]);
  });
  it("puts the longest wait first for waiting filters", () => {
    expect(sortInbox(rows, "waiting").map((c) => c.id)).toEqual(["c", "b", "a"]);
    expect(inboxSortAt(rows[2], "waiting")).toBe("2026-01-01T00:00:00Z");
  });
});
