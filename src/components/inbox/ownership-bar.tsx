"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { api } from "@/components/academy/api";
import { useCan } from "@/hooks/use-can";
import type { Conversation } from "@/types";

/** Who answers this thread (SPEC §9). Only admins change it. Keyed by the caller so server changes reset it. */
export function OwnershipBar({ conversation }: { conversation: Conversation }) {
  const isAdmin = useCan("edit-settings");
  const [state, setState] = useState({ mode: conversation.handling_mode, version: conversation.ownership_version });
  const [busy, setBusy] = useState(false);
  if (!state.mode) return null;

  async function command(body: { mode: "AI" | "HUMAN" } | { resolve: "AI" | "HUMAN" }) {
    setBusy(true);
    const result = await api<{ handling_mode: "AI" | "HUMAN"; ownership_version: number }>(
      `/api/conversations/${conversation.id}/ownership`, "PATCH", { ...body, expectedVersion: state.version },
    );
    if (result) setState({ mode: result.handling_mode, version: result.ownership_version });
    setBusy(false);
  }

  const ai = state.mode === "AI";
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-border bg-card px-3 py-1 text-xs">
      <span role="status">
        {ai ? "AI is answering this chat" : "A person is handling this chat"}
        {!ai && conversation.handoff_reason ? ` · ${conversation.handoff_reason}` : ""}
      </span>
      <div className="flex-1" />
      {isAdmin && (
        <>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => command({ mode: ai ? "HUMAN" : "AI" })}>
            {ai ? "Take over" : "Resume AI"}
          </Button>
          <Button size="sm" variant="ghost" disabled={busy} title="Resolve; AI answers if they write again" onClick={() => command({ resolve: "AI" })}>
            Close → AI
          </Button>
          <Button size="sm" variant="ghost" disabled={busy} title="Resolve; keep a person on this chat" onClick={() => command({ resolve: "HUMAN" })}>
            Close → human
          </Button>
        </>
      )}
    </div>
  );
}
