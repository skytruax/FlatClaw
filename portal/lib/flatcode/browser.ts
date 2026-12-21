import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { publicOrigin } from "@/lib/http/public-origin";
import { audit, browserUser, refused, registerBrowserUsage, scopedUser } from "./access";
import { handleMcp } from "./connections";
import { crateId } from "./crates";
import { handleEssentials } from "./essentials";
import { memberRequest } from "./member-access";
import { chatCompletion } from "./models";
import { sessionPolicy } from "./session";
import { workspaceFiles } from "./workspaces";

const revisionHeader = "x-flatclaw-revision";
const changed = () => refused(409, "access_changed", "Your account or assignments changed. Refresh this workspace.");

// Only the Portal session identifies the caller. Headers pin the tab to the
// account, agent and workspace in which the user selected files or tools.
export async function browserGateway(req: Request, sessionId: string | undefined, path: string[]) {
  const [area, id] = path;
  const get = req.method === "GET";
  const post = req.method === "POST";
  const files = area === "workspaces" && path.length === 2;
  const member = memberRequest(req, sessionId, files ? "application/octet-stream" : "application/json");
  if (member instanceof Response) return member;
  const { headers } = req;
  if (headers.has("authorization") || (headers.has("origin") && headers.get("origin") !== publicOrigin(req)) ||
      (headers.has("sec-fetch-site") && headers.get("sec-fetch-site") !== "same-origin")) {
    return refused(403, "invalid_origin", "Use the signed-in Portal to access browser chat.");
  }
  if (!member.agentId || headers.get("x-flatclaw-account") !== member.userId || headers.get("x-flatclaw-agent") !== member.agentId) return changed();

  const listing = get && area === "workspaces" && path.length === 1;
  const session = get && area === "session" && path.length === 1;
  const completion = post && path.length === 3 && area === "openai" && id === "chat" && path[2] === "completions";
  const tool = post && area === "mcp" && path.length === 2 && /^[a-zA-Z0-9_-]{1,80}$/.test(id);
  if (!listing && !session && !completion && !tool && !(files && (get || post))) {
    return refused(404, "not_found", "That route is not available.");
  }
  const workspace = listing ? "personal" : headers.get("x-flatclaw-workspace");
  if (!workspace || (workspace !== "personal" && !crateId.test(workspace)) ||
      (files && workspace !== (crateId.test(id) ? id : "personal"))) {
    return refused(403, "workspace_not_allowed", "Select the correct workspace first.");
  }
  const recheck = () => {
    const owner = browserUser(member.userId);
    if (!owner || owner.agentId !== member.agentId) return refused(403, "flatcode_off", "Check your FlatClaw Gateway access.");
    return scopedUser(owner, workspace) ?? refused(403, "workspace_not_allowed", "This FlatCrate is unavailable.");
  };
  const user = recheck();
  if (user instanceof Response) return user;
  if (listing) return workspaceFiles(req, user, undefined, recheck);
  const expected = headers.get(revisionHeader);
  if (!session && !expected) return changed();
  const policy = await sessionPolicy(req, user, recheck, true);
  if (policy instanceof Response) return policy;
  // Include assignment and routing changes even if the visible aliases did
  // not change. Do not serialize provider keys into the revision or response.
  const destinations = policy.routes.map(({ model, url }) => [model.id, model.upstream, url]);
  const revision = createHash("sha256").update(JSON.stringify([user.agentId, user.access, policy.panel, destinations])).digest("hex");
  if (expected !== null && expected !== revision) return changed();
  if (session) return Response.json(policy.panel, { headers: { [revisionHeader]: revision, "Cache-Control": "private, no-store" } });
  if (files) {
    const response = await workspaceFiles(req, user, id, recheck);
    if (post && response.ok) audit(user.userId, "flatcode.workspace.upload", user.userId, { id });
    if (get && response.ok && !isDeepStrictEqual(user, recheck())) {
      await response.body?.cancel();
      return changed();
    }
    return response;
  }
  registerBrowserUsage(user.userId);
  if (completion) return chatCompletion(req, user, policy.routes);
  if (id === "essentials") return handleEssentials(req, user, policy.essentials);
  const service = policy.services.find(s => s.id === id && user.access.services.includes(id));
  if (!service) return refused(403, "tool_not_allowed", "This connection is not available.");
  return handleMcp(req, user, id, service);
}
