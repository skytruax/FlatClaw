"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ScheduledTaskDTO } from "@/lib/scheduler/contract";
import ScheduledTasksList from "./ScheduledTasksList";
import ScheduledTaskComposer, {
  composerToBody,
  type ComposerSubmit,
} from "./ScheduledTaskComposer";
import RunHistoryDrawer from "./RunHistoryDrawer";

/**
 * Top-level scheduled-tasks surface. Used both on `/me/scheduled` (the user's
 * own tasks) and inside the admin user-detail page (acting on a target user
 * via `targetUserId`). Stateless over openclaw's cron subsystem — every
 * mutation hits the gateway and re-pulls the list.
 */
export default function ScheduledTasksPanel({
  targetUserId,
}: {
  /** Admin-only: scope all calls to this user's agent. Omit for self. */
  targetUserId?: string;
  /** @deprecated Run details now open in the scheduler itself. */
  chatLinkBase?: string;
}) {
  return <TaskPanel key={targetUserId} targetUserId={targetUserId} />;
}

function TaskPanel({ targetUserId }: { targetUserId?: string }) {
  const [tasks, setTasks] = useState<ScheduledTaskDTO[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [composer, setComposer] = useState<
    { open: true; editing: ScheduledTaskDTO | null } | { open: false }
  >({ open: false });
  const [historyTask, setHistoryTask] = useState<ScheduledTaskDTO | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const latest = useRef(0);

  const timezone = useMemo(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    } catch {
      return "UTC";
    }
  }, []);

  const qsBase = useMemo(() => {
    const qs = new URLSearchParams();
    if (targetUserId) qs.set("targetUserId", targetUserId);
    return qs.toString();
  }, [targetUserId]);

  const fetchTasks = useCallback(async (): Promise<
    { tasks: ScheduledTaskDTO[] } | { error: string }
  > => {
    try {
      const r = await fetch(
        `/api/portal/scheduled-tasks${qsBase ? `?${qsBase}` : ""}`,
      );
      const j = await r.json();
      if (!r.ok) return { error: j.error ?? `HTTP ${r.status}` };
      if (!Array.isArray(j.tasks)) return { error: "Invalid scheduled task response." };
      return { tasks: j.tasks };
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) };
    }
  }, [qsBase]);

  const applyFetchResult = useCallback(
    (res: { tasks: ScheduledTaskDTO[] } | { error: string }) => {
      if ("error" in res) {
        setTasks(null);
        setError(res.error);
      }
      else {
        setError(null);
        setTasks(res.tasks);
      }
    },
    [],
  );

  const refresh = useCallback(async () => {
    const ticket = ++latest.current;
    const result = await fetchTasks();
    if (ticket === latest.current) applyFetchResult(result);
  }, [fetchTasks, applyFetchResult]);

  useEffect(() => { void refresh(); }, [refresh]);

  function withTargetBody<T extends Record<string, unknown>>(body: T): T & { targetUserId?: string } {
    return targetUserId ? { ...body, targetUserId } : body;
  }

  const submitComposer = useCallback(
    async (s: ComposerSubmit): Promise<{ ok: true } | { ok: false; error: string }> => {
      const editing = composer.open ? composer.editing : null;
      const body = composerToBody(s, targetUserId);
      setNotice(null);
      try {
        const r = await fetch(
          editing
            ? `/api/portal/scheduled-tasks/${encodeURIComponent(editing.id)}`
            : "/api/portal/scheduled-tasks",
          {
            method: editing ? "PATCH" : "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          },
        );
        const j = await r.json();
        if (!r.ok) return { ok: false, error: j.error ?? `HTTP ${r.status}` };
        if (!j.task?.id) return { ok: false, error: "Refresh the list to verify this change." };
        await refresh();
        return { ok: true };
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) };
      }
    },
    [composer, refresh, targetUserId],
  );

  async function runMutation(
    task: ScheduledTaskDTO,
    op: () => Promise<Response>,
  ) {
    setBusyId(task.id);
    setActionError(null);
    setNotice(null);
    try {
      const r = await op();
      const j = await r.json();
      if (!r.ok) setActionError(j.error ?? `HTTP ${r.status}`);
      else if (j.reason === "already-running")
        setActionError(`"${task.name}" is already running.`);
      else if (j.ok === false || j.removed === false) setActionError("Task not changed. Refresh and try again.");
      else if (j.enqueued) setNotice(`"${task.name}" queued. Check run history for the result.`);
      else if (j.ran) setNotice(`"${task.name}" ran.`);
      else if (j.ran === false) setActionError(`"${task.name}" not run: ${j.reason ?? "not queued"}.`);
    } catch (e) {
      setActionError(e instanceof Error ? e.message : String(e));
    } finally {
      await refresh();
      setBusyId(null);
    }
  }

  const onRunNow = (task: ScheduledTaskDTO) =>
    runMutation(task, () =>
      fetch(`/api/portal/scheduled-tasks/${encodeURIComponent(task.id)}/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(withTargetBody({})),
      }),
    );

  const onTogglePause = (task: ScheduledTaskDTO) =>
    runMutation(task, () =>
      fetch(`/api/portal/scheduled-tasks/${encodeURIComponent(task.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(withTargetBody({ enabled: !task.enabled })),
      }),
    );

  const onDelete = (task: ScheduledTaskDTO) => {
    if (!confirm(`Delete scheduled task "${task.name}"? This can't be undone.`)) return;
    return runMutation(task, () =>
      fetch(
        `/api/portal/scheduled-tasks/${encodeURIComponent(task.id)}${
          qsBase ? `?${qsBase}` : ""
        }`,
        { method: "DELETE" },
      ),
    );
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-[11px] text-[hsl(var(--fc-fg-muted))]">
          Your Gateway runs these tasks even when the browser is closed. Browser-local files are not available.
        </p>
        <button type="button" disabled={!!busyId} onClick={() => void refresh()} className="fc-btn fc-btn-sm">Refresh</button>
        <button
          type="button"
          onClick={() => setComposer({ open: true, editing: null })}
          className="shrink-0 fc-btn fc-btn-sm fc-btn-primary"
        >
          + New scheduled task
        </button>
      </div>

      {error && (
        <div className="rounded bg-red-50 px-3 py-2 text-xs text-red-700">
          Couldn&apos;t load scheduled tasks: {error}
        </div>
      )}
      {actionError && (
        <div className="rounded bg-amber-50 px-3 py-2 text-xs text-amber-800">{actionError}</div>
      )}
      {notice && <p role="status" className="text-xs text-[hsl(var(--fc-fg-secondary))]">{notice}</p>}

      {!error && (tasks === null ? (
        <div className="rounded-lg border border-[hsl(var(--fc-bg-tertiary))] bg-[hsl(var(--fc-bg-soft))] px-4 py-6 text-center text-sm text-[hsl(var(--fc-fg-muted))]">
          Loading…
        </div>
      ) : (
        <ScheduledTasksList
          tasks={tasks}
          busyId={busyId}
          onRunNow={onRunNow}
          onEdit={(task) => setComposer({ open: true, editing: task })}
          onTogglePause={onTogglePause}
          onDelete={onDelete}
          onViewHistory={(task) => setHistoryTask(task)}
        />
      ))}

      {composer.open && (
        <ScheduledTaskComposer
          editing={composer.editing}
          timezone={timezone}
          onClose={() => setComposer({ open: false })}
          onSubmit={submitComposer}
        />
      )}

      {historyTask && (
        <RunHistoryDrawer
          task={historyTask}
          targetUserId={targetUserId}
          onClose={() => setHistoryTask(null)}
        />
      )}
    </div>
  );
}
