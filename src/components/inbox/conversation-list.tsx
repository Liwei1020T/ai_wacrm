"use client";

import { Fragment, useState, useEffect, useCallback, useMemo, useRef, useSyncExternalStore, type Dispatch, type SetStateAction } from "react";
import { createClient } from "@/lib/supabase/client";
import {
  CONVERSATION_SELECT,
  matchesContactFilters,
  normalizeConversations,
} from "@/lib/inbox/conversations";
import { applyInboxFilter, inboxSortAt, needsStaff, sortInbox, type InboxFilter } from "@/lib/inbox/inbox-filters";
import { handoffReasonText } from "@/lib/inbox/handoff-reason";
import { phoneSearchTerms } from "@/lib/contacts/search-filter";
import { cn } from "@/lib/utils";
import type { Conversation, ConversationStatus, Tag } from "@/types";
import { Search, ChevronDown, X, Bell, Bot, UserRound } from "lucide-react";
import {
  getNotificationPermission,
  readBrowserNotifyPref,
  subscribeBrowserNotifyPref,
  writeBrowserNotifyPref,
} from "@/lib/notifications/browser-notify";
import { formatDistanceToNow } from "date-fns";
import { useLocale, useTranslations } from "next-intl";
import { getDateLocale } from "@/i18n/date-locale";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ScrollArea } from "@/components/ui/scroll-area";
import { scrollFade } from "@/lib/scroll-fade";

interface ConversationListProps {
  activeConversationId: string | null;
  onSelect: (conversation: Conversation) => void;
  conversations: Conversation[];
  onConversationsLoaded: Dispatch<SetStateAction<Conversation[]>>;
  /**
   * Increment to force the fetch effect below to refire. The parent
   * bumps this on realtime reconnect / tab visibility → visible so the
   * list catches up on any events sent while the WS was disconnected
   * or the tab was throttled. Optional so existing callers keep working.
   */
  resyncToken?: number;
  initialFilter?: InboxFilter;
}

const PAGE_SIZE = 50;

const STATUS_COLORS: Record<ConversationStatus, string> = {
  open: "bg-primary",
  pending: "bg-amber-500",
  closed: "bg-muted-foreground",
};


export function ConversationList({
  activeConversationId,
  onSelect,
  conversations,
  onConversationsLoaded,
  resyncToken = 0,
  initialFilter = "all",
}: ConversationListProps) {
  const t = useTranslations("Inbox.conversationList");

  // For the name on a chat a staff member is handling.
  const [teamNames, setTeamNames] = useState<Record<string, string>>({});
  useEffect(() => {
    void createClient()
      .from("profiles")
      .select("user_id, full_name")
      .then(({ data }) => {
        if (data) setTeamNames(Object.fromEntries(data.map((p) => [p.user_id, p.full_name])));
      });
  }, []);
  
  // Grouped by the question each answers: everything, what needs doing, where a chat stands.
  const FILTER_GROUPS: { label: string; value: InboxFilter }[][] = useMemo(() => [
    [
      { label: t("filterAll"), value: "all" },
      { label: t("filterUnread"), value: "unread" },
    ],
    [
      { label: t("filterNeedsStaff"), value: "needs_staff" },
      { label: t("filterWaiting"), value: "waiting" },
      { label: t("filterUnassigned"), value: "unassigned" },
      { label: t("filterExpiring"), value: "expiring" },
    ],
    [
      { label: t("filterStaff"), value: "staff" },
      { label: t("filterOpen"), value: "open" },
      { label: t("filterPending"), value: "pending" },
      { label: t("filterClosed"), value: "closed" },
    ],
  ], [t]);
  // The chosen filter can start off-screen (a Dashboard link), so bring it into view.
  const revealFilter = useCallback((el: HTMLButtonElement | null) => {
    el?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, []);

  // Offer desktop alerts until the browser has an answer either way.
  const offerAlerts = useSyncExternalStore(
    subscribeBrowserNotifyPref,
    () => getNotificationPermission() === "default" && !readBrowserNotifyPref(),
    () => false,
  );
  const enableAlerts = async () => {
    writeBrowserNotifyPref((await Notification.requestPermission()) === "granted");
  };

  const [search, setSearch] = useState("");
  const phone = phoneSearchTerms(search).length ? search.trim() : "";
  const [phoneResult, setPhoneResult] = useState<{
    query: string;
    data: { conversations: Conversation[]; phones: Record<string, string>; more: boolean } | null;
  }>();
  const [filter, setFilter] = useState<InboxFilter>(initialFilter);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);
  const [loadError, setLoadError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [wahaContacts, setWahaContacts] = useState<ReadonlySet<string>>(() => new Set());
  // Contact-based filters (issue #272). Tags use OR logic (a conversation
  // matches if its contact carries any selected tag), consistent with
  // Broadcast audience filtering. Company is an exact match on the field.
  const [tags, setTags] = useState<Tag[]>([]);
  const [selectedTagIds, setSelectedTagIds] = useState<string[]>([]);
  const [selectedCompany, setSelectedCompany] = useState<string | null>(null);

  const phoneQuery = phone ? JSON.stringify({ phone, filter, tagIds: selectedTagIds, company: selectedCompany }) : "";
  const currentPhoneResult = phoneQuery && phoneResult?.query === phoneQuery ? phoneResult : undefined;

  useEffect(() => {
    if (!phoneQuery) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch("/api/conversations/search", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: phoneQuery,
          signal: controller.signal,
        });
        const data = response.ok ? await response.json() : null;
        if (!controller.signal.aborted) setPhoneResult({ query: phoneQuery, data });
      } catch {
        if (!controller.signal.aborted) setPhoneResult({ query: phoneQuery, data: null });
      }
    }, 250);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [phoneQuery, resyncToken]);

  // Keep the latest callback in a ref so the fetch effect below can
  // have a stable, empty-dep identity. Previously the fetch useCallback
  // depended on `onConversationsLoaded`, which depends on the parent's
  // `deepLinkConvId` — so every URL change (including one the parent
  // triggered via router.replace after a click) caused a fresh
  // conversations fetch. That extra refetch was the trigger for the
  // deep-link auto-select running a second time and wiping the active
  // thread's messages.
  // Mutation lives in an effect (not render) per React 19's refs rule;
  // the fetch runs once on mount so it's fine to read the slightly
  // older value — the very next render updates the ref for any
  // subsequent async completion.
  const onConversationsLoadedRef = useRef(onConversationsLoaded);
  useEffect(() => {
    onConversationsLoadedRef.current = onConversationsLoaded;
  });

  // Without this list the 24-hour filter just includes WAHA chats, so a failure is not shown.
  useEffect(() => {
    let cancelled = false;
    void createClient().rpc("waha_contact_ids").then(({ data }) => {
      if (!cancelled && Array.isArray(data)) setWahaContacts(new Set(data as string[]));
    });
    return () => { cancelled = true; };
  }, [resyncToken]);

  // The database pages the list (migration 135); the browser only filters and sorts what it holds, so realtime
  // changes show at once. Typing waits a moment before asking the server.
  const [textSearch, setTextSearch] = useState("");
  useEffect(() => {
    const id = window.setTimeout(() => setTextSearch(phone ? "" : search.trim()), 250);
    return () => window.clearTimeout(id);
  }, [phone, search]);
  const listParams = useMemo(() => ({ filter, tagIds: selectedTagIds, company: selectedCompany, query: textSearch }),
    [filter, selectedTagIds, selectedCompany, textSearch]);
  const listKey = JSON.stringify(listParams);
  const [loadedKey, setLoadedKey] = useState("");
  const loading = loadedKey !== listKey;
  const [cursor, setCursor] = useState<{ at: string; id: string } | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreFailed, setMoreFailed] = useState(false);
  // How many rows the current list holds, so a resync reloads all of them; and which request is current.
  const loadedRef = useRef({ key: "", count: 0 });
  const requestRef = useRef(0);

  const fetchPage = useCallback(async (params: typeof listParams, after: { at: string; id: string } | null, limit: number) => {
    const { data, error } = await createClient()
      .rpc("inbox_conversations", {
        p_filter: params.filter, p_tag_ids: params.tagIds, p_company: params.company, p_query: params.query || null,
        p_after_at: after?.at ?? null, p_after_id: after?.id ?? null, p_limit: limit,
      })
      .select(CONVERSATION_SELECT);
    if (error) {
      // Supabase errors have non-enumerable properties — log fields explicitly
      console.error("Failed to fetch conversations:", { message: error.message, details: error.details, hint: error.hint, code: error.code });
      return null;
    }
    const rows = normalizeConversations(data ?? []);
    const last = rows.at(-1);
    return { rows, next: rows.length === limit && last ? { at: inboxSortAt(last, params.filter), id: last.id } : null };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const request = ++requestRef.current;
    const sameList = loadedRef.current.key === listKey;
    const limit = sameList ? Math.min(500, Math.max(PAGE_SIZE, loadedRef.current.count)) : PAGE_SIZE;
    void fetchPage(listParams, null, limit).then((page) => {
      if (cancelled || request !== requestRef.current) return;
      setLoadedKey(listKey);
      setMoreFailed(false);
      if (!page) {
        setLoadError(true);
        return;
      }
      setLoadError(false);
      loadedRef.current = { key: listKey, count: page.rows.length };
      setCursor(page.next);
      onConversationsLoadedRef.current(page.rows);
    });
    return () => { cancelled = true; };
    // `resyncToken` is included so the parent can force a refetch when
    // the realtime channel reconnects or the tab regains focus — catches
    // up on any events sent while the WS was disconnected or throttled.
  }, [fetchPage, listKey, listParams, resyncToken, retry]);

  const loadMore = useCallback(async () => {
    if (!cursor || loadingMore) return;
    const request = requestRef.current;
    setLoadingMore(true);
    const page = await fetchPage(listParams, cursor, PAGE_SIZE);
    setLoadingMore(false);
    if (request !== requestRef.current) return;
    setMoreFailed(!page);
    if (!page) return;
    loadedRef.current.count += page.rows.length;
    setCursor(page.next);
    onConversationsLoadedRef.current((previous) => {
      const known = new Set(previous.map((c) => c.id));
      return [...previous, ...page.rows.filter((c) => !known.has(c.id))];
    });
  }, [cursor, fetchPage, listParams, loadingMore]);

  // Loads the next page when the end of the list scrolls into view; a fresh observer also fires when
  // a short page leaves the end already visible.
  const [moreSentinel, setMoreSentinel] = useState<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (!moreSentinel || moreFailed) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) void loadMore();
    });
    observer.observe(moreSentinel);
    return () => observer.disconnect();
  }, [loadMore, moreFailed, moreSentinel]);

  // Tag definitions for the filter picker — loaded once so labels/colours
  // stay stable regardless of which conversations happen to be loaded.
  useEffect(() => {
    const supabase = createClient();
    let cancelled = false;
    (async () => {
      const { data } = await supabase.from("tags").select("*").order("name");
      if (!cancelled && data) setTags(data as Tag[]);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Companies of contacts who have a chat, for the company filter.
  const [companies, setCompanies] = useState<string[]>([]);
  useEffect(() => {
    let cancelled = false;
    // shortcut: reads up to 1,000 contacts; move to a distinct-company RPC if the list misses companies.
    void createClient().from("contacts").select("company, conversations!inner(id)").not("company", "is", null).limit(1000)
      .then(({ data }) => {
        if (cancelled || !data) return;
        const set = new Set(data.map((row) => (row.company as string).trim()).filter(Boolean));
        setCompanies([...set].sort((x, y) => x.localeCompare(y)));
      });
    return () => { cancelled = true; };
  }, []);

  const tagsById = useMemo(() => {
    const m = new Map<string, Tag>();
    for (const t of tags) m.set(t.id, t);
    return m;
  }, [tags]);

  const filtered = useMemo(() => {
    const liveById = new Map(conversations.map(c => [c.id, c]));
    const candidates = phone ? (currentPhoneResult?.data?.conversations ?? []).map(c => liveById.get(c.id) ?? c) : conversations;
    let result = applyInboxFilter(candidates, filter, now, wahaContacts);

    // Contact-based filters (tags via OR logic, exact company match).
    if (selectedTagIds.length > 0 || selectedCompany !== null) {
      result = result.filter((c) =>
        matchesContactFilters(c, {
          tagIds: selectedTagIds,
          company: selectedCompany,
        })
      );
    }

    if (!phone && search.trim()) {
      const q = search.toLowerCase();
      result = result.filter((c) => {
        const name = c.contact?.name?.toLowerCase() ?? "";
        const phone = c.contact?.phone?.toLowerCase() ?? "";
        const lastMsg = c.last_message_text?.toLowerCase() ?? "";
        return name.includes(q) || phone.includes(q) || lastMsg.includes(q);
      });
    }

    return sortInbox(result, filter);
  }, [conversations, currentPhoneResult, filter, now, phone, search, selectedTagIds, selectedCompany, wahaContacts]);

  // How many chats each filter holds, counted in the database; recounted shortly after the list changes.
  const [counts, setCounts] = useState<ReadonlyMap<string, number>>(() => new Map());
  useEffect(() => {
    let cancelled = false;
    const id = window.setTimeout(() => {
      void createClient().rpc("inbox_conversation_counts", { p_tag_ids: selectedTagIds, p_company: selectedCompany })
        .then(({ data, error }) => {
          if (!cancelled && !error && data) setCounts(new Map(Object.entries(data as Record<string, number>)));
        });
    }, 400);
    return () => { cancelled = true; window.clearTimeout(id); };
  }, [conversations, now, resyncToken, selectedTagIds, selectedCompany]);

  const toggleTag = (id: string) => {
    setSelectedTagIds((prev) =>
      prev.includes(id) ? prev.filter((t) => t !== id) : [...prev, id]
    );
  };

  const clearContactFilters = () => {
    setSelectedTagIds([]);
    setSelectedCompany(null);
  };

  const hasContactFilters = selectedTagIds.length > 0 || selectedCompany !== null;

  const handleSearchChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      setSearch(e.target.value);
    },
    []
  );

  const handleSelect = useCallback(
    (conv: Conversation) => {
      onSelect(conv);
    },
    [onSelect]
  );

  // J / K step through the visible chats, "/" jumps to search; ignored while typing.
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (e.metaKey || e.ctrlKey || e.altKey || el?.isContentEditable || el?.closest("input, textarea, select, [role=dialog], [role=menu]")) return;
      if (e.key === "/") {
        e.preventDefault();
        searchRef.current?.focus();
        return;
      }
      const step = e.key === "j" ? 1 : e.key === "k" ? -1 : 0;
      if (!step || !filtered.length) return;
      const at = filtered.findIndex((c) => c.id === activeConversationId);
      const next = filtered[Math.min(filtered.length - 1, Math.max(0, at === -1 ? 0 : at + step))];
      if (!next || next.id === activeConversationId) return;
      e.preventDefault();
      onSelect(next);
      document.querySelector(`[data-conversation="${next.id}"]`)?.scrollIntoView({ block: "nearest" });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [filtered, activeConversationId, onSelect]);

  const activeFilter = FILTER_GROUPS.flat().find((o) => o.value === filter);
  const statusFilter = FILTER_GROUPS[FILTER_GROUPS.length - 1].find((o) => o.value === filter);

  return (
    // w-full on mobile so the list occupies the whole viewport when it's
    // the single pane showing; fixed 320px on desktop where it shares the
    // row with the thread + contact sidebar.
    <div className="flex h-full w-full flex-col border-r border-border bg-card lg:w-80">
      {/* Search + Filter */}
      <div className="space-y-2 border-b border-border p-3">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            ref={searchRef}
            value={search}
            onChange={handleSearchChange}
            placeholder={t("searchPlaceholder")}
            aria-label={t("searchPlaceholder")}
            aria-keyshortcuts="/"
            title="Press / to search, J and K to move between chats"
            className="border-border bg-muted pl-9 text-sm text-foreground placeholder-muted-foreground focus:border-primary/50"
          />
        </div>

        {/* Phones: one row that scrolls sideways, with a fade where there is more. Desktop: wraps so every filter shows. */}
        <div
          // A mouse wheel only moves up and down, so turn that into sideways movement.
          onWheel={(e) => { if (!e.deltaX) e.currentTarget.scrollLeft += e.deltaY; }}
          onScroll={scrollFade.onScroll}
          className={cn("-mx-3 flex items-center gap-1 overflow-x-auto py-0.5 pl-3 pr-6 lg:flex-wrap lg:gap-y-1.5 lg:overflow-visible lg:[mask-image:none]", scrollFade.className)}
        >
          {/* The last group (where a chat stands) sits in a menu so the row fits a 320px list. */}
          {FILTER_GROUPS.slice(0, -1).map((group, index) => (
            <Fragment key={group[0].value}>
              {index > 0 && <span aria-hidden className="mx-1 h-4 w-px shrink-0 bg-border" />}
              {group
                // Only Meta chats have a reply window, so this one shows when it has something.
                .filter((o) => o.value !== "expiring" || filter === "expiring" || counts.get("expiring"))
                .map((option) => {
                  const count = counts.get(option.value);
                  const active = filter === option.value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      ref={active ? revealFilter : undefined}
                      aria-pressed={active}
                      onClick={() => setFilter(option.value)}
                      className={cn(
                        "inline-flex h-8 max-sm:min-h-10 shrink-0 scroll-mx-6 items-center gap-1.5 whitespace-nowrap rounded-md border px-2.5 text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
                        active ? "border-primary bg-primary text-primary-foreground" : "border-border text-foreground hover:bg-muted",
                      )}
                    >
                      {option.label}
                      <span
                        className={cn(
                          "tabular-nums",
                          active ? "opacity-80"
                            : !count ? "text-muted-foreground/50"
                            : option.value === "needs_staff" ? "font-semibold text-red-700" : "text-muted-foreground",
                        )}
                      >
                        {count ?? "—"}
                      </span>
                    </button>
                  );
                })}
            </Fragment>
          ))}

          <span aria-hidden className="mx-1 h-4 w-px shrink-0 bg-border" />
          <DropdownMenu>
            <DropdownMenuTrigger
              className={cn(
                "inline-flex h-8 max-sm:min-h-10 shrink-0 items-center gap-1 whitespace-nowrap rounded-md border px-2.5 text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
                statusFilter ? "border-primary bg-primary text-primary-foreground" : "border-border text-foreground hover:bg-muted",
              )}
            >
              {statusFilter ? `${statusFilter.label} ${counts.get(statusFilter.value) ?? "—"}` : t("filterStatus")}
              <ChevronDown className="h-3 w-3 shrink-0" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-48 border-border bg-popover">
              {FILTER_GROUPS[FILTER_GROUPS.length - 1].map((option) => (
                <DropdownMenuCheckboxItem
                  key={option.value}
                  checked={filter === option.value}
                  onCheckedChange={(checked) => setFilter(checked ? option.value : "all")}
                  className="text-sm text-popover-foreground"
                >
                  <span className="flex w-full justify-between gap-2">
                    {option.label}
                    <span className="tabular-nums text-muted-foreground">{counts.get(option.value) ?? "—"}</span>
                  </span>
                </DropdownMenuCheckboxItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>

          {(tags.length > 0 || companies.length > 0) && <span aria-hidden className="mx-1 h-4 w-px shrink-0 bg-border" />}

          {tags.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger
                className={cn(
                  "inline-flex shrink-0 items-center justify-center h-7 gap-1 px-2 text-xs rounded-md hover:bg-muted",
                  selectedTagIds.length > 0
                    ? "text-primary"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {t("tags")}
                {selectedTagIds.length > 0 && (
                  <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-xs font-semibold text-primary-foreground">
                    {selectedTagIds.length}
                  </span>
                )}
                <ChevronDown className="h-3 w-3" />
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="start"
                className="max-h-64 w-56 border-border bg-popover"
              >
                {tags.map((t) => (
                  <DropdownMenuCheckboxItem
                    key={t.id}
                    checked={selectedTagIds.includes(t.id)}
                    onCheckedChange={() => toggleTag(t.id)}
                    className="text-sm text-popover-foreground"
                  >
                    <span className="flex items-center gap-2">
                      <span
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: t.color }}
                      />
                      <span className="truncate">{t.name}</span>
                    </span>
                  </DropdownMenuCheckboxItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}

          {companies.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger
                className={cn(
                  "inline-flex max-w-40 shrink-0 items-center justify-center h-7 gap-1 px-2 text-xs rounded-md hover:bg-muted",
                  selectedCompany
                    ? "text-primary"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                <span className="truncate">{selectedCompany ?? t("company")}</span>
                <ChevronDown className="h-3 w-3 shrink-0" />
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="start"
                className="max-h-64 w-56 border-border bg-popover"
              >
                <DropdownMenuItem
                  onClick={() => setSelectedCompany(null)}
                  className={cn(
                    "text-sm",
                    selectedCompany === null
                      ? "text-primary"
                      : "text-popover-foreground"
                  )}
                >
                  {t("allCompanies")}
                </DropdownMenuItem>
                {companies.map((co) => (
                  <DropdownMenuItem
                    key={co}
                    onClick={() => setSelectedCompany(co)}
                    className={cn(
                      "text-sm",
                      selectedCompany === co
                        ? "text-primary"
                        : "text-popover-foreground"
                    )}
                  >
                    <span className="truncate">{co}</span>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>

        {offerAlerts && (
          <button
            type="button"
            onClick={() => void enableAlerts()}
            className="flex min-h-8 w-full items-center gap-2 rounded-md border border-dashed border-border px-2 text-left text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <Bell aria-hidden className="h-3.5 w-3.5 shrink-0" />
            {t("enableAlerts")}
          </button>
        )}

        {hasContactFilters && (
          <div className="flex flex-wrap items-center gap-1">
            {selectedTagIds.map((id) => {
              const tag = tagsById.get(id);
              return (
                <button
                  key={id}
                  onClick={() => toggleTag(id)}
                  className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs text-foreground hover:bg-muted/70"
                >
                  <span
                    className="h-1.5 w-1.5 shrink-0 rounded-full"
                    style={{ backgroundColor: tag?.color ?? "var(--muted-foreground)" }}
                  />
                  <span className="max-w-24 truncate">{tag?.name ?? t("tags")}</span>
                  <X className="h-3 w-3" />
                </button>
              );
            })}
            {selectedCompany && (
              <button
                onClick={() => setSelectedCompany(null)}
                className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs text-foreground hover:bg-muted/70"
              >
                <span className="max-w-24 truncate">{selectedCompany}</span>
                <X className="h-3 w-3" />
              </button>
            )}
            <button
              onClick={clearContactFilters}
              className="px-1 text-xs text-muted-foreground hover:text-foreground"
            >
              {t("clearAll")}
            </button>
          </div>
        )}
      </div>

      {loadError && <div role="alert" className="p-3 text-sm text-destructive">
        Could not load chats. {conversations.length > 0 && "Showing the last available list."}
        <button className="ml-2 underline" onClick={() => setRetry(n => n + 1)}>Retry</button>
      </div>}
      {/* Conversation Items.
          `min-h-0` is load-bearing: a flex child defaults to
          min-height:auto, so without it this ScrollArea grows to fit
          every conversation instead of shrinking to the remaining
          space — the list then overflows and gets clipped by the
          parent's overflow-hidden with no scrollbar (issue #229). */}
      <ScrollArea className="min-h-0 flex-1">
        {currentPhoneResult?.data?.more && <p className="px-4 py-2 text-xs text-muted-foreground">{t("phoneSearchRefine")}</p>}
        {phone && currentPhoneResult?.data === null ? (
          <p role="alert" className="px-4 py-12 text-center text-sm text-destructive">{t("phoneSearchFailed")}</p>
        ) : (phone ? !currentPhoneResult : loading && !filtered.length) ? (
          <div className="flex items-center justify-center py-12">
            <div className="h-5 w-5 rounded-full border-2 border-primary border-t-transparent motion-safe:animate-spin" />
          </div>
        ) : loadError && !phone && !filtered.length ? null : filtered.length === 0 ? (
          <div className="px-4 py-12 text-center">
            {filter === "all" || search.trim() ? (
              <p className="text-sm text-muted-foreground">{t("noConversations")}</p>
            ) : (
              <>
                <p className="text-sm text-muted-foreground">
                  {t("emptyFilter", { filter: activeFilter?.label ?? "" })}
                </p>
                <button
                  type="button"
                  onClick={() => setFilter("all")}
                  className="mt-3 inline-flex h-8 items-center rounded-md border border-border px-3 text-xs font-medium text-foreground hover:bg-muted"
                >
                  {t("showAll")}
                </button>
              </>
            )}
          </div>
        ) : (
          <div className="flex flex-col">
            {filtered.map((conv) => (
              <ConversationItem
                key={conv.id}
                conversation={conv}
                handlerName={conv.assigned_agent_id ? teamNames[conv.assigned_agent_id] : undefined}
                matchedPhone={currentPhoneResult?.data?.phones[conv.id]}
                isActive={conv.id === activeConversationId}
                onSelect={handleSelect}
                t={t}
              />
            ))}
            {!phone && cursor && (
              <button
                ref={setMoreSentinel}
                type="button"
                onClick={() => void loadMore()}
                disabled={loadingMore}
                className={cn("px-4 py-3 text-center text-xs hover:bg-muted", moreFailed ? "text-destructive" : "text-muted-foreground")}
              >
                {loadingMore ? t("loadingMore") : moreFailed ? t("loadMoreFailed") : t("loadMore")}
              </button>
            )}
          </div>
        )}
      </ScrollArea>
    </div>
  );
}

interface ConversationItemProps {
  handlerName?: string;
  matchedPhone?: string;
  conversation: Conversation;
  isActive: boolean;
  onSelect: (conversation: Conversation) => void;
  t: ReturnType<typeof useTranslations>;
}

function ConversationItem({
  conversation,
  handlerName,
  matchedPhone,
  isActive,
  onSelect,
  t,
}: ConversationItemProps) {
  const dateLocale = getDateLocale(useLocale());
  const contact = conversation.contact;
  const displayName = contact?.name || contact?.phone || matchedPhone || t("unknown");
  const initials = displayName.charAt(0).toUpperCase();
  const statusLabel = t(
    conversation.status === "open" ? "filterOpen" : conversation.status === "pending" ? "filterPending" : "filterClosed",
  );

  const handleClick = useCallback(() => {
    onSelect(conversation);
  }, [onSelect, conversation]);

  const timeAgo = conversation.last_message_at
    ? formatDistanceToNow(new Date(conversation.last_message_at), {
        locale: dateLocale,
        addSuffix: false,
      })
    : "";

  return (
    <button
      onClick={handleClick}
      aria-current={isActive || undefined}
      data-conversation={conversation.id}
      className={cn(
        "flex w-full items-start gap-3 px-3 py-3 text-left transition-colors hover:bg-muted/50",
        isActive && "border-l-2 border-primary bg-muted/70"
      )}
    >
      {/* Avatar */}
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-medium text-foreground">
        {contact?.avatar_url ? (
          // eslint-disable-next-line @next/next/no-img-element -- WhatsApp avatar hosts vary; next/image needs a fixed host list
          <img
            src={contact.avatar_url}
            alt={displayName}
            className="h-10 w-10 rounded-full object-cover"
          />
        ) : (
          initials
        )}
      </div>

      {/* Content */}
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2">
          <span className="truncate text-sm font-medium text-foreground">
            {displayName}
          </span>
          <span className="shrink-0 text-xs text-muted-foreground">{timeAgo}</span>
        </div>
        <div className="mt-0.5 flex items-center justify-between gap-2">
          <p className="truncate text-xs text-muted-foreground">
            {conversation.last_message_text || t("noMessagesYet")}
          </p>
          <div className="flex shrink-0 items-center gap-1.5">
            {conversation.status !== "closed" && conversation.handling_mode === "HUMAN" && (
              needsStaff(conversation) ? (
                <span
                  title={handoffReasonText(conversation.handoff_reason!)}
                  className="flex items-center gap-0.5 rounded bg-red-50 px-1 text-xs font-semibold text-red-700"
                >
                  <UserRound aria-hidden className="h-3 w-3" />
                  {t("needsStaff")}
                </span>
              ) : (
                <span className="flex items-center gap-0.5 text-xs font-medium text-amber-700">
                  <UserRound aria-hidden className="h-3 w-3" />
                  <span className="max-w-24 truncate">{handlerName || t("handledByStaff")}</span>
                </span>
              )
            )}
            {conversation.status !== "closed" && conversation.handling_mode === "AI" && (
              <span className="flex items-center gap-0.5 text-xs text-muted-foreground">
                <Bot aria-hidden className="h-3 w-3" />
                {t("handledByAi")}
              </span>
            )}
            {conversation.unread_count > 0 && (
              <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-xs font-semibold text-primary-foreground">
                {conversation.unread_count}
              </span>
            )}
            <span
              className={cn(
                "h-2 w-2 rounded-full",
                STATUS_COLORS[conversation.status]
              )}
              role="img"
              aria-label={statusLabel}
              title={statusLabel}
            />
          </div>
        </div>
      </div>
    </button>
  );
}
