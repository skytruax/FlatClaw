import { accessFor, audit } from "./access";
import { json } from "./admin";
import { isMember } from "./crates";
import { memberRequest } from "./member-access";
import { workspaceFiles } from "./workspaces";

export async function memberFiles(req: Request, sessionId: string | undefined, id: string) {
  const member = memberRequest(req, sessionId, "application/octet-stream");
  if (member instanceof Response) return member;
  const { userId } = member;
  // Personal files stay on /me/files. Neither an agent ID nor a legacy
  // shared folder grant is a FlatCrate membership.
  if (!isMember(userId, id)) {
    return json({ error: "You do not have access to this FlatCrate." }, 403);
  }
  const result = await workspaceFiles(req, { ...member, access: accessFor(userId), keyId: "portal" }, id);
  if (req.method === "POST" && result.ok) audit(userId, "flatcode.workspace.upload", userId, { id });
  return result;
}
