import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { removeSavedLogins } from "./saved-logins";

/** A gateway with a login store: shared logins are listed for every agent, as OpenClaw does. */
function fakeGateway(shared: string[], own: Record<string, string[]> = {}, opts: { stuck?: boolean } = {}) {
  const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
  return {
    calls,
    async call(method: string, params: Record<string, unknown>) {
      calls.push({ method, params });
      const agentId = params.agentId as string;
      if (method === "agents.list") return { agents: [{ id: "main" }, { id: "ana" }] };
      if (method === "models.authStatus") {
        return { providers: [
          { provider: "openai", profiles: [...shared, ...(own[agentId] ?? [])].map((profileId) => ({ profileId })) },
          { provider: "anthropic", profiles: [{ profileId: "anthropic:default" }] },
        ] };
      }
      if (method === "models.authLogout" && !opts.stuck) {
        const ids = params.profileIds as string[];
        for (const list of [shared, own[agentId] ?? []]) for (const id of ids) if (list.includes(id)) list.splice(list.indexOf(id), 1);
      }
      return {};
    },
  };
}
const logouts = (g: ReturnType<typeof fakeGateway>) => g.calls.filter((c) => c.method === "models.authLogout").map((c) => c.params);

describe("logins saved in a gateway's own store", () => {
  it("removes shared ones and an agent's own, only for the portal's provider", async () => {
    const g = fakeGateway(["openai:default"], { ana: ["openai:ana"] });
    assert.deepEqual(await removeSavedLogins(g), ["openai:default", "openai:ana"]);
    assert.deepEqual(logouts(g), [
      { agentId: "main", provider: "openai", profileIds: ["openai:default"] },
      { agentId: "ana", provider: "openai", profileIds: ["openai:ana"] },
    ]);
  });
  it("changes nothing when there are none", async () => {
    const g = fakeGateway([]);
    assert.deepEqual(await removeSavedLogins(g), []);
    assert.deepEqual(logouts(g), []);
  });
  it("throws when a login is still there, so that no new endpoint is written", async () => {
    await assert.rejects(removeSavedLogins(fakeGateway(["openai:default"], {}, { stuck: true })), /still holds saved logins for main: openai:default/);
  });
});
