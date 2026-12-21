import { z } from "zod";
import { audit } from "@/lib/flatcode/access";
import { json } from "@/lib/flatcode/admin";
import { readJson } from "@/lib/flatcode/completion";
import { gatewayClientFor } from "@/lib/gateways/registry";
import { transcriptToBubbles } from "@/lib/openclaw/transcript";
import type { ScheduledTranscript } from "./contract";
import { buildSchedule, ScheduleBuildError } from "./cron-expr";
import {
  getOwnedCronJob, listCronJobs, resolveActingAgent, ScheduledTaskForbidden,
  ScheduledTaskNotFound, toScheduledRunDTO, toScheduledTaskDTO,
} from "./server";
import { isGatewayOwnedJob } from "./gateway-owned";

const clock = { hour: z.int().min(0).max(23), minute: z.int().min(0).max(59) };
const frequency = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("once"), at: z.iso.datetime({ offset: true }) }),
  z.strictObject({ kind: z.literal("daily"), ...clock }),
  z.strictObject({ kind: z.literal("weekly"), days: z.array(z.int().min(0).max(6)).min(1).max(7), ...clock }),
  z.strictObject({ kind: z.literal("monthly"), day: z.int().min(1).max(31), ...clock }),
  z.strictObject({ kind: z.literal("every"), n: z.int().positive().max(525600), unit: z.enum(["hours", "minutes"]) }),
  z.strictObject({ kind: z.literal("custom"), expr: z.string().trim().min(1).max(256) }),
]);
const task = z.strictObject({
  name: z.string().trim().min(1).max(200), instruction: z.string().trim().min(1).max(32000),
  description: z.string().trim().max(4000).optional(), frequency,
  timezone: z.string().trim().min(1).max(100).optional(),
  thinking: z.enum(["off", "low", "medium", "high"]).optional(), announce: z.boolean().optional(),
});
const update = task.partial().extend({ enabled: z.boolean().optional() });
const invalid = (error: string) => json({ error }, 400);
type Job = Parameters<typeof toScheduledTaskDTO>[0];
type Run = Parameters<typeof toScheduledRunDTO>[0];
type Caller = { id: string; admin: boolean; deviceValid?: (agentId: string) => boolean };
const identifier = /^[\w-]{1,128}$/;
// Timed run IDs include colons and a slot token. Manual ones are cron-request.<uuid>.
const runIdentifier = /^[\w-][\w.:-]{0,2047}$/;

function belongsToJob(run: Run, agentId: string, id: string) {
  if (run.jobId !== id || (run.agentId != null && run.agentId !== agentId)) return false;
  if (run.runId != null && (typeof run.runId !== "string" || !runIdentifier.test(run.runId) ||
      (run.runId.startsWith("cron:") && !run.runId.startsWith(`cron:${id}:`)))) return false;
  // A skipped run may not have opened a session. Never resolve such a run to a transcript.
  if (run.sessionKey == null) return run.sessionId == null;
  return typeof run.sessionId === "string" && identifier.test(run.sessionId) &&
    run.sessionKey === `agent:${agentId}:cron:${id}:run:${run.sessionId}`;
}

// Both transports use the same OpenClaw jobs. Only a Portal administrator can
// name another owner; a device never inherits its owner's administrator role.
export async function scheduledTasks(req: Request, caller: Caller, path: string[]) {
  const [id, operation, runId] = path;
  const { method } = req;
  const query = new URL(req.url).searchParams;
  const readingRuns = method === "GET" && operation === "runs";
  const supported = (path.length === 0 && (method === "GET" || method === "POST")) ||
    (path.length === 1 && (method === "PATCH" || method === "DELETE")) ||
    (path.length === 2 && (readingRuns || (operation === "run" && method === "POST"))) ||
    (path.length === 3 && readingRuns && typeof runId === "string" && runIdentifier.test(runId));
  if (!supported || (path.length && (typeof id !== "string" || !identifier.test(id) || id === "status"))) {
    return json({ error: "Unknown scheduled task operation." }, 404);
  }
  const hasJson = method === "POST" || method === "PATCH";
  for (const key of query.keys()) {
    const allowed = (key === "targetUserId" && !hasJson) || (key === "limit" && readingRuns && !runId);
    if (!allowed || query.getAll(key).length > 1) {
      return invalid("Unexpected scheduled task parameters.");
    }
  }
  let body: Record<string, unknown> = {};
  if (hasJson) {
    if (req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
      return json({ error: "JSON required." }, 415);
    }
    try {
      const input = await readJson(req);
      if (!input || typeof input !== "object" || Array.isArray(input)) return invalid("Invalid scheduled task.");
      body = input as Record<string, unknown>;
    } catch (e) {
      if (e instanceof RangeError) return json({ error: "Request too large." }, 413);
      if (e instanceof SyntaxError || e instanceof TypeError) return invalid("Invalid scheduled task.");
      throw e;
    }
  } else if (req.body && !(await req.body.getReader().read()).done) {
    return invalid("Unexpected scheduled task body.");
  }
  const target = hasJson ? body.targetUserId : query.get("targetUserId") ?? undefined;
  if (target !== undefined && (caller.deviceValid || typeof target !== "string" || !identifier.test(target))) {
    return invalid("Invalid scheduled task owner.");
  }
  delete body.targetUserId;
  if (operation === "run" && Object.keys(body).length) return invalid("Unexpected run options.");
  const resolve = () => resolveActingAgent(caller.id, caller.admin && !caller.deviceValid, target);
  const resolved = resolve();
  if (!resolved.ok) return json({ error: resolved.error }, resolved.status);
  const { agentId, userId } = resolved.agent;
  const valid = () => {
    if (caller.deviceValid) return caller.deviceValid(agentId);
    const live = resolve();
    return live.ok && live.agent.agentId === agentId;
  };
  const denied = () => json({ error: "Gateway access changed." }, 403);
  if (!valid()) return denied();
  try {
    if (method === "GET" && !id) {
      const tasks = (await listCronJobs(agentId)).filter(job => job.agentId === agentId).map(toScheduledTaskDTO);
      return valid() ? json({ agentId, tasks }) : denied();
    }
    const current = id ? await getOwnedCronJob(id, agentId) : null;
    const client = await gatewayClientFor(agentId);
    if (!valid()) return denied();
    const log = (action: string, metadata: object) => audit(caller.id, `scheduler.${action}`, userId,
      { jobId: id, ...metadata, ...(caller.deviceValid && { source: "desktop" }) });
    if (readingRuns && runId) {
      const missing = () => json({ error: "Run transcript unavailable." }, 404);
      if (current?.sessionTarget !== "isolated") return missing();
      const page = await client.call<{ entries: Run[]; hasMore?: boolean }>("cron.runs", { id, runId, limit: 2 });
      const run = page.entries[0];
      if (page.hasMore || page.entries.length !== 1 || run.runId !== runId || !run.sessionKey || !belongsToJob(run, agentId, id)) {
        return missing();
      }
      if (!valid()) return denied();
      // chat.history cannot resolve an isolated cron generation. Never accept a
      // session key or a cursor from the client, or fall back to another run.
      const history = await client.call<{
        messages: Parameters<typeof transcriptToBubbles>[0]; nextCursor?: string;
        jobId?: string; runId?: string; sessionKey?: string; sessionId?: string;
      }>("cron.history", { id, runId });
      if (!valid()) return denied();
      for (const field of ["jobId", "runId", "sessionKey", "sessionId"] as const) {
        if (field in history && history[field] !== run[field]) return missing();
      }
      const messages: ScheduledTranscript["messages"] = [];
      for (const { role, text } of transcriptToBubbles(history.messages)) {
        if ((role === "user" || role === "assistant") && text) messages.push({ role, text });
      }
      return json({ runId, messages, truncated: !!history.nextCursor } satisfies ScheduledTranscript);
    }
    if (readingRuns) {
      const limit = Math.max(1, Math.min(200, Math.floor(Number(query.get("limit")) || 50)));
      const result = await client.call<{ entries?: Run[] }>("cron.runs", { id, limit, sortDir: "desc" });
      const runs = (result.entries ?? []).filter(run => belongsToJob(run, agentId, id)).map(toScheduledRunDTO);
      return valid() ? json({ runs }) : denied();
    }
    if (operation === "run") {
      const result = await client.call<{ ok?: boolean; ran?: boolean; reason?: string; enqueued?: boolean }>("cron.run", { id, mode: "force" });
      log("run-now", { ran: !!result.ran, enqueued: !!result.enqueued });
      return valid() ? json({ ok: result.ok !== false, ran: result.ran === true, enqueued: result.enqueued === true, reason: result.reason ?? null }) : denied();
    }
    if (method === "DELETE") {
      const result = await client.call<{ removed?: boolean }>("cron.remove", { id });
      log("delete", { name: current?.name });
      return valid() ? json({ ok: true, removed: result.removed === true }) : denied();
    }
    const parsed = (current ? update : task).safeParse(body);
    if (!parsed.success) return invalid("Check the name, instructions and schedule.");
    const { name, description, instruction, thinking, announce, timezone, frequency: input } = parsed.data;
    const patch: Record<string, unknown> = {};
    if (name) patch.name = name;
    if (description !== undefined) patch.description = description;
    if (input) {
      const tz = timezone ?? (current?.schedule.kind === "cron" ? current.schedule.tz : undefined) ?? "UTC";
      try { new Intl.DateTimeFormat("en", { timeZone: tz }); }
      catch (error) { if (error instanceof RangeError) return invalid("Choose a valid time zone."); throw error; }
      patch.schedule = buildSchedule(input, tz);
      if (input.kind === "once" && Date.parse(input.at) <= Date.now()) return invalid("Choose a time in the future.");
    }
    if (instruction || thinking) patch.payload = {
      kind: "agentTurn", ...(instruction && { message: instruction }),
      ...((thinking || !current) && { thinking: thinking ?? "medium" }),
    };
    if (!current || announce !== undefined) patch.delivery = { mode: announce ? "announce" : "none" };
    if (typeof body.enabled === "boolean") patch.enabled = body.enabled;
    if (!Object.keys(patch).length) return invalid("Nothing to update.");
    // Keep the disabled job as the ownership record for cron.runs/cron.history.
    // This includes edits and resumes of one-shots originally set to auto-delete.
    if (input || current?.schedule.kind === "at") patch.deleteAfterRun = false;
    const job = current ? await client.call<Job>("cron.update", { id, patch })
      : await client.call<Job>("cron.add", { agentId, enabled: true, sessionTarget: "isolated", wakeMode: "now", ...patch });
    if (job.agentId !== agentId || (current && job.id !== id) || isGatewayOwnedJob(job)) return denied();
    log(current ? "update" : "create", { jobId: job.id, fields: Object.keys(patch) });
    return valid() ? json({ task: toScheduledTaskDTO(job) }) : denied();
  } catch (error) {
    if (error instanceof ScheduledTaskForbidden) return json({ error: "Not your scheduled task." }, 403);
    if (error instanceof ScheduledTaskNotFound) return json({ error: "Scheduled task not found." }, 404);
    if (error instanceof ScheduleBuildError) return invalid(error.message);
    // RPC diagnostics may contain the gateway address or the task instruction.
    return json({ error: "OpenClaw could not complete the request. Refresh tasks before retrying." }, 502);
  }
}
