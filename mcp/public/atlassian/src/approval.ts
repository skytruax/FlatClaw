import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { JiraApiError } from "./jira-client.js";

// Operation data only. A transcript is not authority to supply a REST path,
// method, headers, or a credential. Portal derives those on human approval.
export function pendingApprovalResult(tool: string, { workspace, binding }: { workspace: string; binding: string }, args: object): CallToolResult {
  const text = JSON.stringify({
    action: tool, status: "PENDING_HUMAN_APPROVAL", executed: false,
    approval: {
      service: "jira", kind: tool, title: `Atlassian: ${tool.replaceAll("_", " ")}`,
      requestedByAgentId: process.env.OPENCLAW_AGENT_ID, approverPolicy: { mode: "self" },
    },
    composedRequest: { tool, workspace, binding, args },
    notice: "Not executed. Review the exact request in the FlatClaw human approvals queue.",
  });
  if (Buffer.byteLength(text) > 512 * 1024) throw new JiraApiError("Approval is too large");
  return { content: [{ type: "text", text }] };
}
