import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isGatewayOwnedJob, isMigratedHeartbeatMonitor } from "./gateway-owned";

// The job OpenClaw 2026.12.1's Doctor made out of one agent's retired heartbeat monitor
// (shape taken from a real migration; ids shortened).
const migrated = {
  id: "4501e425",
  agentId: "nate-flatclaw-org",
  name: "Proactive check (nate-flatclaw-org)",
  enabled: false,
  schedule: { kind: "every", everyMs: 1_800_000 },
  sessionTarget: "session:agent:nate-flatclaw-org:main",
  idleOnly: true,
  payload: { kind: "agentTurn", message: "Review your automation scratch checklist", skipIfScratchEmpty: true },
  delivery: { mode: "announce", target: "owner" },
};

describe("gateway-owned jobs", () => {
  it("recognizes the monitors OpenClaw declared up to 2026.10", () => {
    assert.equal(isGatewayOwnedJob({ declarationKey: "heartbeat:main" }), true);
    assert.equal(isGatewayOwnedJob({ declarationKey: "skill-collection-review:someone" }), true);
    assert.equal(isGatewayOwnedJob({ declarationKey: "user:report" }), false);
  });

  it("recognizes the job Doctor makes out of a retired heartbeat monitor", () => {
    assert.equal(isMigratedHeartbeatMonitor(migrated), true);
    assert.equal(isGatewayOwnedJob(migrated), true);
    assert.equal(isGatewayOwnedJob({ ...migrated, agentId: "main", name: "heartbeat-main" }), true);
  });

  it("does not hide a task a user scheduled", () => {
    // What the portal itself creates: no idleOnly, no scratch condition.
    const userTask = { agentId: "nate-flatclaw-org", name: "Monday report", payload: { kind: "agentTurn", message: "Write the report" } };
    assert.equal(isGatewayOwnedJob(userTask), false);
    // Same name as the monitor, but an ordinary task: still the user's.
    assert.equal(isGatewayOwnedJob({ ...userTask, name: "Proactive check (nate-flatclaw-org)" }), false);
    // A monitor-shaped job that belongs to another agent's name.
    assert.equal(isGatewayOwnedJob({ ...migrated, agentId: "keith-flatclaw-org" }), false);
    assert.equal(isGatewayOwnedJob({}), false);
  });
});
