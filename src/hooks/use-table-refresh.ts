"use client";

import { useEffect, useId, useRef } from "react";
import { createClient } from "@/lib/supabase/client";

/**
 * Calls `onChange` (debounced) whenever a row in any of `tables` changes, so a page that
 * loads through API routes stays current while other admins or the AI work. Realtime
 * applies each table's RLS, so only rows of the user's own account trigger a reload.
 * The tables must be in the `supabase_realtime` publication (migration 098).
 */
export function useTableRefresh(tables: readonly string[], onChange: () => void, delayMs = 400) {
  const id = useId();
  const callback = useRef(onChange);
  useEffect(() => { callback.current = onChange; });
  const key = tables.join(",");

  useEffect(() => {
    const supabase = createClient();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const fire = () => {
      clearTimeout(timer);
      timer = setTimeout(() => callback.current(), delayMs);
    };
    let channel = supabase.channel(`table-refresh-${id}-${key}`);
    for (const table of key.split(",")) {
      channel = channel.on("postgres_changes", { event: "*", schema: "public", table }, fire);
    }
    channel.subscribe();
    return () => {
      clearTimeout(timer);
      void supabase.removeChannel(channel);
    };
  }, [id, key, delayMs]);
}
