"use client";

import { useState } from "react";
import { ReceptionDetail } from "../agents/reception-detail";
import { ReplyTimeline } from "../agents/reply-timeline";
import { Bot, ChevronDown, UserRound } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { api } from "@/components/academy/api";
import { useCan } from "@/hooks/use-can";
import { handoffReasonText } from "@/lib/inbox/handoff-reason";
import type { Conversation } from "@/types";

/** Who answers this thread (SPEC §9). Only admins change it. Keyed by the caller so server changes reset it. */
export function OwnershipBar({ conversation, handlerName, onResolved }: { conversation: Conversation; handlerName?: string; onResolved: () => void }) {
  const isAdmin = useCan("edit-settings");
  const [state, setState] = useState({ mode: conversation.handling_mode, version: conversation.ownership_version });
  const [busy, setBusy] = useState(false);
  if (!state.mode) return null;

  async function command(body: { mode: "AI" | "HUMAN" } | { resolve: "AI" | "HUMAN" }) {
    setBusy(true);
    const result = await api<{ handling_mode: "AI" | "HUMAN"; ownership_version: number }>(
      `/api/conversations/${conversation.id}/ownership`, "PATCH", { ...body, expectedVersion: state.version },
    );
    if (result) {
      setState({ mode: result.handling_mode, version: result.ownership_version });
      if ("resolve" in body) onResolved();
    }
    setBusy(false);
  }

  const ai = state.mode === "AI";
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-border bg-card px-4 py-1.5 text-xs">
      <span role="status" className="flex min-w-48 flex-1 items-center gap-1.5 text-muted-foreground max-sm:basis-full">
        {ai ? <Bot className="size-3.5 shrink-0" aria-hidden /> : <UserRound className="size-3.5 shrink-0" aria-hidden />}
        <span>
          {conversation.status === "closed" ? "Chat closed" : ai ? "AI is answering this chat" : handlerName ? "Handled by " + handlerName : "Awaiting staff assignment"}
          {conversation.status !== "closed" && !ai && conversation.handoff_reason ? ` · ${handoffReasonText(conversation.handoff_reason)}` : ""}
        </span>
      </span>
      {isAdmin && !ai && <ReceptionDetail conversation={conversation.id} />}
      {isAdmin && <ReplyTimeline conversation={conversation.id} />}
      {!isAdmin && <span className="ml-auto text-muted-foreground">Ask an admin to take over or close this chat</span>}
      {isAdmin && (
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <Button size="sm" variant="outline" disabled={busy} onClick={() => command({ mode: ai ? "HUMAN" : "AI" })}>
            {ai ? "Take over" : "Resume AI"}
          </Button>
          {conversation.status !== "closed" && <DropdownMenu>
            <DropdownMenuTrigger disabled={busy} className={buttonVariants({ size: "sm", variant: "ghost", className: "max-sm:min-h-10" })}>
              Close <ChevronDown className="size-3.5" aria-hidden />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-72">
              <DropdownMenuGroup>
                <DropdownMenuLabel>Close this chat. If the parent writes again:</DropdownMenuLabel>
                <CloseOption icon={Bot} title="AI replies" detail="AI answers the next message by itself"
                  onSelect={() => command({ resolve: "AI" })} />
                <CloseOption icon={UserRound} title="Staff replies" detail="AI stays off; the chat waits for a person"
                  onSelect={() => command({ resolve: "HUMAN" })} />
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>}
        </div>
      )}
    </div>
  );
}

function CloseOption({ icon: Icon, title, detail, onSelect }: {
  icon: typeof Bot; title: string; detail: string; onSelect: () => void
}) {
  return (
    <DropdownMenuItem onClick={onSelect} className="items-start gap-2.5 py-2">
      <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
      <span className="flex flex-col gap-0.5">
        <span className="font-medium">{title}</span>
        <span className="text-xs text-muted-foreground">{detail}</span>
      </span>
    </DropdownMenuItem>
  );
}
