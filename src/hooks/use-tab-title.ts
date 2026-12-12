"use client";

import { useEffect } from "react";

/** "(3) Inbox — Art Sport CRM": waiting chats show from another browser tab. */
export function useTabTitle(page: string, unread: number): void {
  useEffect(() => {
    const wanted = `${unread ? `(${unread}) ` : ""}${page} — Art Sport CRM`;
    const apply = () => {
      if (document.title !== wanted) document.title = wanted;
    };
    apply();
    // Next re-renders <title> on navigation; put ours back.
    const observer = new MutationObserver(apply);
    observer.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  }, [page, unread]);
}
