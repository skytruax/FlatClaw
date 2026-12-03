/**
 * Jobs the gateway owns, as opposed to tasks a user scheduled.
 *
 * Up to openclaw 2026.10 the gateway's own monitors were config-owned cron
 * jobs: a heartbeat for the default agent and a "skill collection review" for
 * EVERY agent (created disabled under the tenant baseline). The gateway
 * re-created them and reverted edits, so to a portal user they were not
 * scheduled tasks. They are told apart by a reserved `declarationKey`
 * namespace; this mirrors `isSystemMonitorDeclaration` in
 * openclaw/src/cron/system-owned-declaration.ts.
 *
 * 2026.11 took the heartbeat out of the config. Doctor turns the monitor of
 * every agent that existed before the upgrade into an ordinary job with no
 * declarationKey, named "Proactive check (<agentId>)" (the default agent's is
 * "heartbeat-<agentId>"), idle-only and skipped while its scratch list is
 * empty. On a tenant it arrives disabled, because the earlier baseline had the
 * heartbeat off. A user never asked for it and it has nowhere to report to, so
 * it is treated like the monitor it replaces: left out of the task list, which
 * also keeps it out of reach of the edit, run and delete routes. An agent
 * created on 2026.11 or later gets no such job (the contract probe checks).
 *
 * Pure module (no DB, no gateway client) so the contract probe can share it.
 */
const GATEWAY_OWNED_DECLARATIONS = ["heartbeat:", "skill-collection-review:"];

export interface MaybeGatewayOwnedJob {
  declarationKey?: unknown;
  agentId?: unknown;
  name?: unknown;
  idleOnly?: unknown;
  payload?: unknown;
}

/** The job Doctor (2026.11+) makes out of an agent's retired heartbeat monitor. */
export function isMigratedHeartbeatMonitor(job: MaybeGatewayOwnedJob): boolean {
  if (typeof job.agentId !== "string" || typeof job.name !== "string") return false;
  const named = job.name === `Proactive check (${job.agentId})` || job.name === `heartbeat-${job.agentId}`;
  const payload = (job.payload ?? {}) as { kind?: unknown; skipIfScratchEmpty?: unknown };
  return named && job.idleOnly === true && payload.kind === "agentTurn" && payload.skipIfScratchEmpty === true;
}

export function isGatewayOwnedJob(job: MaybeGatewayOwnedJob): boolean {
  const key = job.declarationKey;
  if (typeof key === "string" && GATEWAY_OWNED_DECLARATIONS.some((ns) => key.startsWith(ns))) return true;
  return isMigratedHeartbeatMonitor(job);
}
