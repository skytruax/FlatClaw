import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { auditLog, users } from "@/lib/db/schema";
import { auditFilters } from "@/app/(admin)/admin/audit/filters";
import AccessCard, { AccessForm } from "@/components/flatcode/AccessCard";
import GatewayCatalog from "@/components/flatcode/GatewayCatalog";
import { checkAssignment, PolicyCheck } from "@/components/flatcode/PolicyCheck";

type Profile = ComponentProps<typeof AccessForm>["initial"];
const key = { id: "one", label: "Laptop", expiresAt: null, revokedAt: null, lastUsedAt: null, lastPanel: null };
const profile: Profile = {
  access: {
    enabled: true, modelIds: ["small"], defaultModelId: "small", weeklyTokenLimit: 100,
    services: [], workspaceIds: [], instructions: "",
  },
  hasAgent: true, models: [{ id: "small", name: "Small", provider: "openai" }],
  modelProblem: null, unavailable: [], services: [], setup: [], spaces: [], keys: [key], used: 40,
};

function render(changes: Partial<Profile> = {}) {
  return renderToStaticMarkup(createElement(AccessForm, {
    initial: { ...profile, ...changes }, url: "/unused", hasTools: true,
  }));
}

describe("FlatClaw Gateway in the Portal", () => {
  it("keeps setup anchors visible while loading and distinguishes primary endpoint configurations", () => {
    const card = renderToStaticMarkup(createElement(AccessCard, { userId: "one", hasTools: true }));
    assert.match(card, /id="gateway-access"/);
    assert.match(card, /Loading FlatClaw Gateway/);
    const catalog = (primary: "chat" | "responses" | "missing") =>
      renderToStaticMarkup(createElement(GatewayCatalog, { presets: [], primary, users: [] }));
    assert.match(catalog("chat"), /id="gateway-catalog".*FlatClaw Gateway catalog.*href="\/admin\/gateway".*Chat completions configured/);
    assert.match(catalog("responses"), /Responses API.*needs Chat completions/);
    assert.match(catalog("missing"), /href="#inference".*Set a Chat completions endpoint/);
  });

  it("offers user selection and Synthetic import without preselecting a person or granting access", () => {
    const users = ["first", "second"].map(id => ({ id, email: `${id}@example.org` }));
    const props = { users, primary: "chat" as const };
    const html = renderToStaticMarkup(createElement(GatewayCatalog, { ...props, presets: [{
      id: "ergo", name: "Amazon Ergo", upstream: "hf:Amazon-FMR/Ergo", passthrough: "synthetic",
      images: false, context: 8192, output: 2048, places: 3,
    }] }));
    assert.match(html, /Models by user.*Choose a user.*first@example.org.*second@example.org/);
    assert.match(html, /disabled=""[^>]*>Assign models<.*Import from Synthetic/);
    assert.doesNotMatch(renderToStaticMarkup(createElement(GatewayCatalog, { ...props, presets: [] })), /Import from Synthetic/);
  });

  it("groups actual model grants under their sources, not the gateway", () => {
    const html = render({ models: [{ ...profile.models[0], synthetic: true }, { id: "large", name: "Large", provider: "flatclaw-private" }] });
    assert.match(html, /Synthetic passthrough.*Set Small as default.*Private SGLang endpoint.*Large/);
    assert.doesNotMatch(html, /Set FlatClaw Gateway as default/);
    assert.match(render({ models: [] }), /Add or import models in the catalog/);
  });

  it("guides setup without requiring optional connections or folders", () => {
    assert.match(render({ hasAgent: false }), /href="#agent-setup"/);
    assert.match(render({ access: { ...profile.access, enabled: false } }), /enable FlatClaw Gateway and save access/);
    assert.match(render({ models: [] }), /Check the OpenClaw agent/);
    assert.match(render({ models: [{ ...profile.models[0], id: "other" }] }), /star it as the default/);
    assert.match(render({ access: { ...profile.access, services: ["missing"] } }), /Review unavailable selections/);
    assert.match(render(), /1 active device key/);
  });

  it("does not count expired or revoked keys as active", () => {
    const inactive = [
      { ...key, id: "two", expiresAt: "2000-01-01T00:00:00Z" },
      { ...key, id: "three", revokedAt: "2000-01-01T00:00:00Z" },
    ];
    assert.match(render({ keys: inactive }), /No active device keys.*href="#device-keys"/);
    assert.match(render({ keys: [key, ...inactive] }), /1 active device key/);
  });

  it("checks the chosen device, saved assignment, agent policy and weekly allowance", () => {
    const model = (changes: Partial<Profile>) => checkAssignment({ ...profile, ...changes }, "one", "model:small");
    assert.equal(model({}).status, "Eligible");
    assert.equal(model({}).passed.at(-1), "60 tokens remaining this week");
    assert.match(model({ access: { ...profile.access, enabled: false } }).reason, /disabled/);
    assert.match(model({ keys: [] }).reason, /Create a device key/);
    assert.match(model({ keys: [{ ...key, expiresAt: "2000-01-01T00:00:00Z" }] }).reason, /expired/);
    assert.match(model({ keys: [{ ...key, revokedAt: "2000-01-01T00:00:00Z" }] }).reason, /revoked/);
    assert.deepEqual(model({ keys: [] }).passed, ["Gateway enabled for this user"]);
    assert.equal(checkAssignment(profile, "one", "model:other").status, "Blocked");
    assert.match(model({ models: [], unavailable: [{ id: "small", name: "Small", denied: true }] }).reason, /policy denies/);
    assert.match(model({ models: [] }).reason, /unavailable/);
    assert.match(model({ used: 100 }).reason, /Weekly limit reached/);
  });

  it("warns when a saved permission cannot be used to start a new session", () => {
    const data = { ...profile, models: [], spaces: [{ id: "ops", name: "Operations" }],
      access: { ...profile.access, workspaceIds: ["ops"] } };
    assert.equal(checkAssignment(data, "one", "folder:ops").status, "Member");
    assert.match(checkAssignment(data, "one", "model:small").reason, /unavailable/);
    const outdated = { ...profile, access: { ...profile.access, defaultModelId: "other", modelIds: ["small", "other"] } };
    assert.match(renderToStaticMarkup(createElement(PolicyCheck, { data: outdated })), /This model is unavailable/);
  });

  it("separates folder and connection assignments from model limits and tool approvals", () => {
    const data = { ...profile, used: 100, spaces: [{ id: "ops", name: "Operations" }],
      services: [{ id: "jira", name: "Jira" }], access: { ...profile.access, workspaceIds: ["ops"], services: ["jira"] } };
    assert.equal(checkAssignment(data, "one", "folder:ops").status, "Member");
    assert.equal(checkAssignment(data, "one", "folder:other").status, "Blocked");
    assert.match(checkAssignment(data, "one", "service:jira").reason, /may require approval/);
    assert.equal(checkAssignment({ ...data, services: [] }, "one", "service:jira").status, "Blocked");
    const html = renderToStaticMarkup(createElement(PolicyCheck, { data }));
    assert.match(html, /Laptop.*Small.*Jira.*Operations.*Weekly limit reached/);
  });

  it("shows remaining usage and a capped meter only for a finite weekly limit", () => {
    assert.match(render(), /60 remaining.*Monday at 00:00 UTC/);
    assert.match(render({ used: 101 }), /Weekly limit reached.*0 remaining.*aria-valuenow="100"/);
    assert.doesNotMatch(render({ access: { ...profile.access, weeklyTokenLimit: null } }), /remaining|role="meter"|Weekly limit reached/);
  });

  it("includes Gateway changes and managed decisions in the audit filter, not chat decisions", (t) => {
    const db = drizzle(":memory:");
    t.after(() => db.$client.close());
    migrate(db, { migrationsFolder: "./lib/db/migrations" });
    db.insert(users).values({ id: "one", email: "one@example.org", passwordHash: "unused", role: "admin" }).run();
    db.insert(auditLog).values([
      { id: "access", action: "flatcode.access" },
      { id: "catalog", action: "flatcode.catalog" },
      { id: "key", action: "flatcode.key.revoked" },
      { id: "managed", action: "approval.denied", metadata: { origin: "flatcode" } },
      { id: "chat", action: "approval.denied", metadata: { toolCallId: "one" } },
      { id: "tool", action: "tool-policy.allow" },
      { id: "login", action: "login" },
    ].map(event => ({ ...event, actorUserId: "one" }))).run();
    const ids = (name: string) => db.select({ id: auditLog.id }).from(auditLog)
      .where(auditFilters.find(f => f.key === name)!.where).orderBy(auditLog.id).all().map(row => row.id);
    assert.match(render(), /href="\/admin\/audit\?filter=gateway"/);
    assert.deepEqual(ids("gateway"), ["access", "catalog", "key", "managed"]);
    assert.deepEqual(ids("tool-policy"), ["tool"]);
    assert.deepEqual(ids("other"), ["chat", "login"]);
  });
});
