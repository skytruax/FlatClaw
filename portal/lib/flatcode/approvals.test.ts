import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { test } from "node:test";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import type { ManagedMcpService } from "@/lib/openclaw/managed-mcp";

test("managed approvals", async (t) => {
  // The Portal opens its database at import time. No tenant files, gateway or
  // MCP server are needed: exercise the real migrations and policy reader.
  process.env.PORTAL_DB_PATH = ":memory:";
  process.env.PORTAL_SECRETS_KEY = randomBytes(32).toString("hex");
  process.env.FLATCLAW_GATEWAY_MODE = "shared";
  process.env.PORTAL_GATEWAY_TOKEN = "test-only";
  process.env.PORTAL_GATEWAY_URL = "ws://127.0.0.1:1";
  process.env.PORTAL_PUBLIC_URL = "https://portal.example/path?private=discard";
  process.env.TEST_APPROVAL_SERVICE_URL = "https://service.example/mcp";
  process.env.AUTH_URL = "https://portal.example";
  const secret = process.env.AUTH_SECRET = randomBytes(32).toString("hex");
  const { db, schema } = await import("@/lib/db/client");
  migrate(db, { migrationsFolder: "./lib/db/migrations" });
  const { flatcodeApprovals: table, users, serviceCredentials, auditLog } = schema;
  const { deviceUser, scopedUser } = await import("./access");
  const { ApprovalQueueFull, queueApproval, listManagedApprovals, decideApproval, isManagedApprovalId } = await import("./approvals");
  const { ConnectionBusy } = await import("./connections-client");
  const { registerManagedMcpService, managedMcpServerName } = await import("@/lib/openclaw/managed-mcp");
  const { gatewayToolName } = await import("@/lib/openclaw/agent-tool-policy");
  const { getGatewayClient } = await import("@/lib/openclaw/adapter");
  const service = "approval-test";
  const tool = "hold_send";
  const marker = "private-composed-content";
  const calls: Parameters<NonNullable<ManagedMcpService["executeApproval"]>>[0][] = [];
  let fail = false, busy = false;
  const plugin: ManagedMcpService = {
    service, prefix: "approval-test-", label: "Test", description: "Approval test",
    auth: { kind: "form", fields: [] }, capabilityScope: "approval-test.token",
    remote: { urlEnvVar: "TEST_APPROVAL_SERVICE_URL" },
    readStatus: async (id) => ({ connected: id === "owner" }),
    deleteCredential: async () => {},
    executeApproval: async (input) => {
      if (busy) throw new ConnectionBusy();
      calls.push(input);
      if (fail) throw new Error(marker);
      return { summary: marker };
    },
  };
  registerManagedMcpService(plugin);
  registerManagedMcpService({ ...plugin, service: "other", prefix: "other-" });
  const server = managedMcpServerName(plugin, "owner-agent");
  const toolName = gatewayToolName(server, tool);
  const deny: string[] = [];
  let duringScan: (() => void) | undefined;
  const envelope = {
    status: "PENDING_HUMAN_APPROVAL", executed: false,
    approval: {
      service, kind: "send", title: marker, requestedByAgentId: "wrong-agent",
      approverPolicy: { mode: "self" },
    },
    composedRequest: { tool, args: { body: marker } }, whyNotAutomatic: [marker],
    notice: "do not keep this notice",
  };
  t.mock.method(getGatewayClient(), "call", async (method: string, params: { agentId: string }) => {
    if (method === "config.get") return { parsed: {
      agents: { entries: { "owner-agent": { tools: { deny } } } },
      mcp: { servers: { [server]: { url: process.env.TEST_APPROVAL_SERVICE_URL }, "jira-owner-agent": { command: "node" } } },
    } };
    if (method === "sessions.list") {
      duringScan?.();
      return { sessions: params.agentId === "owner-agent" ? [{ key: "agent:owner-agent:main" }] : [] };
    }
    if (method === "chat.history") return { messages: [{
      role: "toolResult", toolCallId: "from-agent", toolName,
      content: JSON.stringify({ ...envelope, approval: { ...envelope.approval, requestedByAgentId: "owner-agent" } }),
    }] };
    throw new Error("Unexpected gateway call");
  });

  db.insert(users).values(["owner", "reviewer", "wrong"].map((id) => ({
    id, email: `${id}@example.invalid`, passwordHash: "unused", agentId: `${id}-agent`,
  }))).run();
  db.insert(schema.serviceSettings).values({ service, enabled: true }).run();
  db.insert(serviceCredentials).values([
    { id: "a", service, userId: "reviewer", data: { role: "manager" } },
    { id: "b", service: "other", userId: "wrong", data: { role: "manager" } },
  ]).run();
  db.insert(schema.flatcodeAccess).values({
    userId: "owner", enabled: true, services: [service], instructions: "", modelIds: ["test"],
    defaultModelId: "test", workspaceIds: [], updatedAt: new Date(),
  }).run();
  db.insert(schema.flatcodeKeys).values({
    id: "device", label: "test", userId: "owner", secretHash: "unused", createdAt: new Date(),
  }).run();
  const user = deviceUser("device")!;
  function row(id: string) {
    return db.select().from(table).where(eq(table.id, id)).get()!;
  }
  async function queue(payload: unknown = envelope) {
    const instruction = await queueApproval(user, service, tool, payload);
    assert.match(instruction, /Not done yet.*https:\/\/portal\.example\/me\/approvals.*do not try again/);
    assert.doesNotMatch(instruction, /private|discard|wrong-agent|device/);
    const id = instruction.match(/\((FC-[A-Z0-9]+)\)/)?.[1];
    assert.ok(id && isManagedApprovalId(id));
    return id;
  }

  await t.test("sealed at rest; concurrent approves and a deny execute once as the requester", async () => {
    const id = await queue();
    const stored = row(id);
    assert.ok(stored.sealed);
    assert.equal(JSON.stringify(stored).includes(marker), false);
    assert.equal(stored.expiresAt.getTime() - stored.createdAt.getTime(), 7 * 86_400_000);
    const item = listManagedApprovals("owner").pending[0];
    assert.equal(item.requestedByAgentId, "owner-agent");
    assert.deepEqual(item.composedRequest, envelope.composedRequest);
    assert.equal(listManagedApprovals("reviewer").pending.length, 0);
    assert.equal(await decideApproval("reviewer", id, "approved"), null);
    assert.equal(calls.length, 0);
    const [winner, duplicate, denied] = await Promise.all([
      decideApproval("owner", id, "approved"), decideApproval("owner", id, "approved"),
      decideApproval("owner", id, "denied"),
    ]);
    assert.equal(winner?.decision, "done");
    assert.equal(duplicate?.alreadyResolved, true);
    assert.equal(denied?.decision, "approved");
    assert.equal(calls.length, 1);
    assert.equal(calls[0].requestedByAgentId, "owner-agent");
    assert.deepEqual(calls[0].composedRequest, envelope.composedRequest);
    assert.ok(winner?.confirmationRef);
    assert.equal(row(id).confirmationRef, winner.confirmationRef);
    assert.equal((await decideApproval("owner", id, "approved"))?.confirmationRef, winner.confirmationRef);
    const audit = db.select().from(auditLog).all();
    assert.equal(audit.length, 1);
    assert.equal(audit[0].action, "approval.approved");
    assert.equal((audit[0].metadata as { confirmationRef: string }).confirmationRef, winner.confirmationRef);
    assert.equal(JSON.stringify([winner, audit]).includes(marker), false);
    assert.equal(listManagedApprovals("owner").resolved[0].composedRequest, undefined);
    assert.equal(listManagedApprovals("owner").resolved[0].executionSummary, undefined);
  });

  await t.test("the device sees only routed summaries, not human review data or a decision API", async () => {
    const { createKey, revokeKey } = await import("./access");
    const route = await import("@/app/api/flatcode/v1/approvals/route");
    assert.equal("POST" in route, false);
    const key = createKey("owner", "owner", "test device", null);
    const id = await queue();
    const before = calls.length;
    const read = (query = "", extra: Record<string, string> = {}) => route.GET(new Request(
      `https://portal.example/api/flatcode/v1/approvals${query}`, { headers: {
        authorization: `Bearer ${key}`, "x-flatcode-panel":"7.9.3", "x-flatcode-device":"fixture", ...extra,
      } }));
    const response = await read();
    assert.equal(response.status, 200);
    assert.match(response.headers.get("cache-control")!, /no-store/);
    const summary = await response.json();
    assert.deepEqual(summary.pending.map((r: {source:string}) => r.source).sort(), ["agent", "gateway"]);
    assert.ok(summary.pending.some((r: {reference?:string}) => r.reference === id));
    assert.equal(summary.resolved[0].decision, "done");
    assert.doesNotMatch(JSON.stringify(summary), /private-composed|owner-agent|from-agent|sessionKey|confirmationRef|@example/);
    assert.equal((await read("?agent=wrong-agent")).status, 400);
    assert.equal((await read("", {"x-flatclaw-workspace":"personal"})).status, 400);
    assert.equal((await read("", {authorization:""})).status, 401);
    duringScan = () => revokeKey("owner", "owner", key.split("_")[1]);
    const revoked = await read();
    duringScan = undefined;
    assert.equal(revoked.status, 403);
    assert.equal((await revoked.json()).pending, undefined);
    assert.equal((await read()).status, 401);
    assert.equal(row(id).status, "pending");
    assert.equal(calls.length, before);
    await decideApproval("owner", id, "denied");
  });

  await t.test("only a current role on this service can decide a routed action", async () => {
    const id = await queue({ ...envelope, approval: {
      ...envelope.approval, approverPolicy: { mode: "role", role: "manager" },
    } });
    assert.equal(listManagedApprovals("reviewer").pending[0].routedToYou, "role");
    assert.equal(listManagedApprovals("owner").pending.length, 0);
    assert.equal(listManagedApprovals("wrong").pending.length, 0);
    assert.equal(await decideApproval("wrong", id, "approved"), null);
    assert.equal(await decideApproval("owner", id, "approved"), null);
    const role = (value: string) => db.update(serviceCredentials).set({ data: { role: value } })
      .where(eq(serviceCredentials.id, "a")).run();
    role("staff");
    assert.equal(await decideApproval("reviewer", id, "denied"), null);
    assert.equal(row(id).status, "pending");
    role("manager");
    assert.equal((await decideApproval("reviewer", id, "approved"))?.decision, "done");
    assert.equal(row(id).decidedBy, "reviewer");
    assert.equal(calls.at(-1)?.requestedByAgentId, "owner-agent");
    assert.equal(calls.at(-1)?.approverUserId, "reviewer");
    assert.equal(calls.at(-1)?.targetUserId, "owner");
  });

  await t.test("denials and expired requests never run; contents clear after 30 days", async () => {
    const before = calls.length;
    const denied = await queue();
    await decideApproval("owner", denied, "denied");
    assert.equal((await decideApproval("owner", denied, "approved"))?.decision, "denied");
    const expired = await queue();
    const past = new Date(Date.now() - 1000);
    db.update(table).set({ expiresAt: past }).where(eq(table.id, expired)).run();
    assert.equal((await decideApproval("owner", expired, "approved"))?.decision, "expired");
    assert.deepEqual(row(expired).decidedAt, past);
    assert.equal(calls.length, before);
    db.update(table).set({ decidedAt: new Date(Date.now() - 30 * 86_400_000) }).where(eq(table.id, denied)).run();
    listManagedApprovals("owner");
    assert.equal(row(denied).sealed, null);
    assert.ok(row(expired).sealed);
  });

  await t.test("service failure is terminal and redacted from responses, audit and logs", async (sub) => {
    const logs: unknown[] = [];
    for (const key of ["error", "warn", "log", "info"] as const) {
      sub.mock.method(console, key, (...args: unknown[]) => logs.push(args.map(String)));
    }
    const id = await queue();
    const before = calls.length;
    fail = true;
    const result = await decideApproval("owner", id, "approved");
    fail = false;
    assert.equal(result?.decision, "failed");
    assert.equal(row(id).confirmationRef, null);
    assert.equal((await decideApproval("owner", id, "approved"))?.alreadyResolved, true);
    assert.equal(calls.length, before + 1);
    assert.equal(JSON.stringify([result, logs, db.select().from(auditLog).all()]).includes(marker), false);
  });

  await t.test("changed tool policy, revoked device and disabled access stop dispatch", async () => {
    const before = calls.length;
    const blocked = await queue();
    deny.push(toolName);
    assert.equal((await decideApproval("owner", blocked, "approved"))?.decision, "failed");
    deny.length = 0;
    const revoked = await queue();
    db.update(schema.flatcodeKeys).set({ revokedAt: new Date() }).run();
    assert.equal((await decideApproval("owner", revoked, "approved"))?.decision, "failed");
    db.update(schema.flatcodeKeys).set({ revokedAt: null }).run();
    const disabled = await queue();
    db.update(schema.flatcodeAccess).set({ enabled: false }).run();
    assert.equal((await decideApproval("owner", disabled, "approved"))?.decision, "failed");
    db.update(schema.flatcodeAccess).set({ enabled: true }).run();
    assert.equal(calls.length, before);
  });

  await t.test("malformed envelopes and transplanted ciphertext fail closed", async () => {
    for (const payload of [null, { ...envelope, executed: true }, { ...envelope, composedRequest: null },
      { ...envelope, approval: { ...envelope.approval, approverPolicy: { mode: "role" } } },
      { ...envelope, approval: { ...envelope.approval, service: "other" } },
      { ...envelope, composedRequest: { tool: "another_tool" } }]) {
      await assert.rejects(queueApproval(user, service, tool, payload), /approval/);
    }
    const a = await queue();
    const b = await queue();
    db.update(table).set({ sealed: row(a).sealed }).where(eq(table.id, b)).run();
    const list = listManagedApprovals("owner");
    assert.equal(list.incomplete, true);
    assert.deepEqual(list.pending.map((item) => item.toolCallId), [a]);
    await assert.rejects(decideApproval("owner", b, "approved"));
    assert.equal(row(b).status, "pending");
  });

  await t.test("automatic execution needs an exact, unexecuted self-proposal, never a role or different tool", async () => {
    const { automaticRequest } = await import("./approvals");
    const tool = "create_issue", service = "jira";
    const approval = { service, kind: tool, approverPolicy: { mode: "self" } };
    const proposal = { status: "PENDING_HUMAN_APPROVAL", executed: false, approval, composedRequest: { tool } };
    assert.deepEqual(automaticRequest(service, tool, proposal), proposal.composedRequest);
    for (const change of [{ executed: true }, { executed: undefined }, { composedRequest: {} }, { composedTransfer: { tool } },
      { whyNotAutomatic: ["Review required"] }, { approval: { ...approval, requestedByRole: "staff" } },
      { approval: { ...approval, kind: "delete_attachment" } }, { approval: { ...approval, service: "other" } },
      { approval: { ...approval, approverPolicy: { mode: "role", role: "manager" } } }]) {
      assert.throws(() => automaticRequest(service, tool, { ...proposal, ...change }));
    }
  });

  await t.test("the agent queue still reads transcripts and resolves through its original audit flow", async () => {
    const { findPending, resolveApproval, listApprovals } = await import("@/lib/openclaw/approvals");
    const pending = await findPending("owner-agent", "from-agent");
    assert.ok(pending);
    const result = await resolveApproval({ pending, decision: "approved", approverUserId: "owner", targetUserId: "owner" });
    const list = await listApprovals("owner-agent");
    assert.equal(list.pending.length, 0);
    assert.equal(list.resolved.length, 1);
    assert.equal(list.resolved[0].confirmationRef, result.confirmationRef);
  });

  await t.test("only sealed Jira create receipts follow the routed done items to Portal and device history", async sub => {
    const { createKey } = await import("./access");
    const { runAutomaticWrite } = await import("./approvals");
    const { jiraBinding, setJiraCredential } = await import("@/lib/credentials/jira");
    const { ensureCapabilityToken } = await import("@/lib/oauth/capability-tokens");
    const { executeJiraApproval } = await import("@/lib/openclaw/services/jira/execute");
    const { decrypt } = await import("@/lib/crypto/aes-gcm");
    const { encode } = await import("next-auth/jwt");
    const headers = new Headers({ host: "portal.example" });
    sub.mock.method(createRequire(import.meta.url)("next/headers"), "headers", async () => headers);
    const { GET: portal } = await import("@/app/api/portal/approvals/route");
    const { GET: device } = await import("@/app/api/flatcode/v1/approvals/route");
    const key = createKey("owner", "owner", "status", null);
    const readDevice = () => device(new Request("https://portal.example/api/flatcode/v1/approvals", { headers: {
      authorization: `Bearer ${key}`, "x-flatcode-panel": "7.9.3", "x-flatcode-device": "fixture",
    } }));
    async function readPortal(id = "owner", query = "") {
      const salt = "__Secure-authjs.session-token";
      const token = { id, role: id === "reviewer" ? "admin" : "user" };
      headers.set("cookie", `${salt}=${await encode({ token, salt, secret })}`);
      const response = await portal(new Request(`https://portal.example/api/portal/approvals${query}`));
      assert.equal(response.status, 200);
      return response.json();
    }
    const crateId = `crate-${"b".repeat(32)}`;
    db.insert(schema.flatCrates).values({ id: crateId, name: "Issues" }).run();
    db.insert(schema.flatCrateMembers).values({ crateId, userId: "owner" }).run();
    db.insert(schema.flatCrateServices).values({ crateId, userId: "owner", service: "jira", mode: "write" }).run();
    db.insert(schema.serviceSettings).values({ service: "jira", enabled: true }).run();
    db.update(users).set({ role: "admin" }).where(eq(users.id, "reviewer")).run();
    const scoped = scopedUser(user, crateId)!;
    const workspace = "https://example.atlassian.net";
    process.env.FLATCLAW_JIRA_MCP_ENTRY = "offline";
    await setJiraCredential("owner", { workspaceUrl: workspace, email: "member@example.invalid", apiToken: "unused" });
    await ensureCapabilityToken("owner", "jira.token");
    const args = { project_key: "TEST", issue_type: "Task", fields: { summary: marker } };
    const request = { tool: "create_issue", workspace, binding: jiraBinding("owner"), args };
    const receipt = (n: number) => `Created Jira issue [TEST-${n}](${workspace}/browse/TEST-${n}).`;
    let writes = 0;
    sub.mock.method(globalThis, "fetch", async () => Response.json({ key: `TEST-${++writes}`, self: "https://untrusted.invalid" }, { status: 201 }));
    const instruction = await queueApproval(scoped, "jira", request.tool, {
      ...envelope, approval: { service: "jira", kind: request.tool, approverPolicy: { mode: "self" } },
      executionSummary: receipt(99), composedRequest: request,
    });
    const manual = instruction.match(/FC-[A-F0-9]{20}/)![0];
    assert.doesNotMatch(JSON.stringify(await (await readDevice()).json()), /TEST-99|executionSummary|private-composed/);
    const decision = await decideApproval("owner", manual, "approved");
    assert.equal(decision?.executionSummary, receipt(1));
    assert.deepEqual(await decideApproval("owner", manual, "approved"), {
      decision: "done", alreadyResolved: true, confirmationRef: decision?.confirmationRef,
    });
    const alias = "jira_create_issue";
    await runAutomaticWrite(scoped, "jira", alias, randomBytes(16).toString("hex"), async () => {
      const result = await executeJiraApproval({ kind: alias, requestedByAgentId: "owner-agent", approverUserId: "owner",
        targetUserId: "owner", composedRequest: { ...request, tool: alias } });
      return result?.summary ?? null;
    });
    const auto = listManagedApprovals("owner").resolved.find(item => item.toolName === alias)!.toolCallId;
    for (const [name, invalid] of [[alias, receipt(3).replace("browse/TEST-3", "browse/TEST-4")],
      [alias, receipt(3).replace("atlassian.net", "attacker.invalid")], [alias, `${receipt(3)} ${marker}`], ["add_comment", receipt(3)]]) {
      await runAutomaticWrite(scoped, "jira", name, randomBytes(16).toString("hex"), async () => invalid);
    }
    const human = await readPortal();
    const summary = await (await readDevice()).json();
    assert.doesNotMatch(JSON.stringify(summary), /TEST-99|TEST-3|private-composed|untrusted|attacker|composedRequest|confirmationRef|owner-agent/);
    assert.doesNotMatch(JSON.stringify(db.select().from(auditLog).all()), /TEST-\d|atlassian\.net/);
    for (const [i, reference] of [manual, auto].entries()) {
      const stored = row(reference);
      assert.doesNotMatch(JSON.stringify(stored), /TEST-\d|atlassian\.net|private-composed/);
      const aad = JSON.stringify(["flatcode-approval", reference, "owner", "device", "owner-agent", "jira", stored.tool, crateId]);
      const payload = JSON.parse(decrypt(JSON.parse(stored.sealed!), aad));
      assert.deepEqual(Object.keys(payload).sort(), ["approval", "executionSummary"]);
      assert.equal(payload.executionSummary, receipt(i + 1));
      const item = human.resolved.find((r: { toolCallId: string }) => r.toolCallId === reference);
      assert.equal(item.executionSummary, receipt(i + 1));
      assert.equal(item.origin, "flatcode");
      assert.doesNotMatch(JSON.stringify(item), /composedRequest|reasons|private-composed|untrusted/);
      assert.deepEqual(summary.resolved.find((r: { reference: string }) => r.reference === reference), {
        source: "gateway", service: "jira", reference, decision: "done", at: stored.decidedAt!.getTime(), executionSummary: receipt(i + 1),
      });
    }
    assert.doesNotMatch(JSON.stringify(await readPortal("reviewer")), /TEST-\d/);
    assert.doesNotMatch(JSON.stringify(await readPortal("reviewer", "?agent=owner-agent")), /TEST-\d/);
    db.update(table).set({ status: "failed" }).where(eq(table.id, auto)).run();
    assert.doesNotMatch(JSON.stringify(await (await readDevice()).json()), /TEST-2/);
    db.update(schema.flatCrateServices).set({ mode: "read" }).where(eq(schema.flatCrateServices.crateId, crateId)).run();
    assert.doesNotMatch(JSON.stringify(await readPortal()), /TEST-\d/);
    assert.doesNotMatch(JSON.stringify(await (await readDevice()).json()), /TEST-\d/);
    db.update(table).set({ decidedAt: new Date(Date.now() - 30 * 86_400_000) }).where(eq(table.id, manual)).run();
    listManagedApprovals("owner");
    assert.equal(row(manual).sealed, null);
    assert.equal(writes, 2);
  });

  await t.test("the queue holds 25 requests per member and recovers busy and stalled approvals", async () => {
    const waiting = () => db.select().from(table).all().filter(r => r.userId === "owner" && r.status === "pending");
    const ids: string[] = [];
    while (waiting().length < 25) ids.push(await queue());
    await assert.rejects(queueApproval(user, service, tool, envelope), ApprovalQueueFull);
    await assert.rejects(queueApproval(user, service, tool, envelope), /25 actions already wait for review/);
    assert.equal(waiting().length, 25);

    // The connector was busy: nothing was sent, the request returns to the queue and can be decided again.
    const [kept, stalled, recent] = ids;
    const before = calls.length;
    busy = true;
    assert.deepEqual(await decideApproval("owner", kept, "approved"), { decision: "busy", alreadyResolved: false });
    busy = false;
    assert.deepEqual([row(kept).status, row(kept).decidedAt, row(kept).decidedBy, calls.length], ["pending", null, null, before]);
    assert.equal((await decideApproval("owner", kept, "approved"))?.decision, "done");
    assert.equal(calls.length, before + 1);
    // A decision frees a place.
    ids.push(await queue());

    // A restart between the claim and its outcome: the row is closed as failed, never retried.
    db.update(table).set({ status: "approved", decidedAt: new Date(Date.now() - 16 * 60_000), decidedBy: "owner" }).where(eq(table.id, stalled)).run();
    db.update(table).set({ status: "approved", decidedAt: new Date(), decidedBy: "owner" }).where(eq(table.id, recent)).run();
    listManagedApprovals("owner");
    assert.deepEqual([row(stalled).status, row(recent).status], ["failed", "approved"]);
    assert.equal((await decideApproval("owner", stalled, "approved"))?.alreadyResolved, true);
    assert.equal(calls.length, before + 1);

    // The inbox returns everything that waits and only the 50 latest outcomes.
    // Rows left by earlier cases, one with a damaged seal, are closed directly.
    for (const { id } of waiting()) {
      if (ids.includes(id)) await decideApproval("owner", id, "denied");
      else db.update(table).set({ status: "denied", decidedAt: new Date() }).where(eq(table.id, id)).run();
    }
    for (let i = 0; i < 30; i++) await decideApproval("owner", await queue(), "denied");
    const inbox = listManagedApprovals("owner");
    assert.equal(inbox.pending.length, 0);
    assert.equal(inbox.resolved.length, 50);
    const all = db.select().from(table).all().filter(r => r.userId === "owner" && r.status !== "pending" && r.sealed && r.decidedAt);
    assert.ok(all.length > 50);
    const newest = all.sort((a, b) => b.decidedAt!.getTime() - a.decidedAt!.getTime()).slice(0, 50).map(r => r.decidedAt!.getTime());
    assert.equal(Math.min(...inbox.resolved.map(r => r.decidedAt)), Math.min(...newest));
  });

  await t.test("FlatCrate actions require a write grant for requester and reviewer and expire on edits", async () => {
    const { saveCrate } = await import("./crates");
    const id = `crate-${"f".repeat(32)}`;
    db.insert(schema.flatCrates).values({ id, name: "Finance" }).run();
    const owner = { userId: "owner", files: "read" as const, services: [{ id: service, mode: "write" as const }] };
    const reviewer = { userId: "reviewer", files: "write" as const, services: [{ id: service, mode: "read" as const }] };
    saveCrate("owner", { name: "Finance", members: [owner, reviewer] }, { id, revision: 1 });
    const before = calls.length;
    const scoped = scopedUser(user, id)!;
    const instruction = await queueApproval(scoped, service, tool, { ...envelope, approval: {
      ...envelope.approval, approverPolicy: { mode: "role", role: "manager" },
    } });
    const pending = instruction.match(/\((FC-[A-Z0-9]+)\)/)![1];
    assert.equal(listManagedApprovals("reviewer").pending.some(p => p.toolCallId === pending), false);
    assert.equal(await decideApproval("reviewer", pending, "approved"), null);
    assert.equal(row(pending).status, "pending");
    saveCrate("owner", { name: "Finance", members: [
      { ...owner, services: [] }, { ...reviewer, services: owner.services },
    ] }, { id, revision: 2 });
    // The edit expires the request. It stays in the requester's inbox as expired,
    // without its contents, and can never be decided or run.
    assert.equal(row(pending).status, "expired");
    assert.ok(row(pending).sealed);
    for (const who of ["reviewer", "owner"]) {
      const late = await decideApproval(who, pending, "approved");
      assert.ok(late === null || (late.decision === "expired" && late.alreadyResolved), who);
    }
    await assert.rejects(queueApproval(scoped, service, tool, envelope), /no longer available/);
    saveCrate("owner", { name: "Finance", members: [owner] }, { id, revision: 3 });
    await assert.rejects(queueApproval(scoped, service, tool, envelope), /no longer available/);
    assert.equal(calls.length, before);
  });
});
