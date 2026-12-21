"use client";

import { useState, type ReactNode } from "react";
import FileExplorer from "@/components/files/FileExplorer";
import { SessionList } from "@/components/sessions/SessionList";
import ApprovalsPanel, { useApprovals } from "@/components/approvals/ApprovalsPanel";

interface SidebarTabsProps {
  agentId: string;
  targetUserId: string;
  activeSessionKey: string;
  className?: string;
  initialTab?: "sessions" | "files" | "approvals";
  gatewayFiles?: ReactNode;
}

type TabKey = "sessions" | "files" | "approvals";

export function SidebarTabs({
  agentId,
  targetUserId,
  activeSessionKey,
  className,
  initialTab = "sessions",
  gatewayFiles,
}: SidebarTabsProps) {
  const [tab, setTab] = useState<TabKey>(gatewayFiles ? "files" : initialTab);

  const approvals = useApprovals(agentId);
  const pendingCount = approvals.data?.pending.length ?? 0;

  return (
    <div
      className={
        "flex flex-col fc-card overflow-hidden " +
        (className ?? "")
      }
    >
      <div
        role="tablist"
        className="flex border-b border-[hsl(var(--fc-bg-tertiary))] text-xs"
      >
        {!gatewayFiles && <Tab label="Sessions" active={tab === "sessions"} onClick={() => setTab("sessions")} />}
        <Tab label="Files" active={tab === "files"} onClick={() => setTab("files")} />
        <Tab
          label="Approvals"
          badge={pendingCount}
          active={tab === "approvals"}
          onClick={() => setTab("approvals")}
        />
      </div>
      <div className="flex-1 min-h-0">
        {gatewayFiles && <div className={tab === "files" ? "flex h-full min-h-0 flex-col" : "hidden"}>{gatewayFiles}</div>}
        {tab === "approvals" ? (
          <ApprovalsPanel {...approvals} />
        ) : gatewayFiles ? null : tab === "sessions" ? (
          <SessionList
            agentId={agentId}
            targetUserId={targetUserId}
            activeKey={activeSessionKey}
          />
        ) : (
          <FileExplorer
            agentId={agentId}
            targetUserId={targetUserId}
            className="h-full border-0 rounded-none ring-0 bg-transparent"
          />
        )}
      </div>
    </div>
  );
}

function Tab({
  label,
  active,
  onClick,
  badge,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
  badge?: number;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={
        "flex-1 px-3 py-2 transition inline-flex items-center justify-center gap-1.5 " +
        (active
          ? "text-[hsl(var(--fc-fg-primary))] font-medium border-b-2 border-[hsl(var(--brand-accent))] -mb-px"
          : "text-[hsl(var(--fc-fg-muted))] hover:text-[hsl(var(--fc-fg-secondary))]")
      }
    >
      {label}
      {badge != null && badge > 0 && (
        <span className="inline-flex items-center justify-center min-w-[1.1rem] h-[1.1rem] px-1 rounded-full text-[10px] font-bold bg-[hsl(var(--brand-accent))] text-[hsl(var(--brand-accent-fg))]">
          {badge}
        </span>
      )}
    </button>
  );
}
