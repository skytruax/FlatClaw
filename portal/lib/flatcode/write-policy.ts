import { and, eq } from "drizzle-orm";
import { db, schema } from "@/lib/db/client";
import { reportFailure } from "@/lib/http/failure";
import { getManagedMcpService, type ManagedMcpService } from "@/lib/openclaw/managed-mcp";

// The Atlassian connector publishes two names for the same operations. Link
// only registered pairs, never strip arbitrary prefixes from MCP tool names.
const jiraPairs = [
  ["create_issue", "jira_create_issue"], ["update_issue", "jira_update_issue"],
  ["assign_issue", "jira_assign_issue"], ["transition_issue", "jira_transition_issue"],
  ["create_issue_link", "jira_create_issue_link"], ["add_comment", "jira_add_comment"],
  ["add_worklog", "jira_add_worklog"], ["get_issue", "jira_get_issue"],
  ["search_issues", "jira_search"], ["list_transitions", "jira_get_transitions"],
  ["list_link_types", "jira_get_link_types"], ["list_projects", "jira_get_all_projects"],
  ["list_project_components", "jira_get_project_components"], ["list_project_versions", "jira_get_project_versions"],
  ["list_project_issue_types", "jira_get_project_issue_types"], ["get_issue_type_fields", "jira_get_create_fields"],
  ["list_assignable_users", "jira_search_assignable_users"],
];

// The same choices drive the editor, validation on save and policy reads.
// Neither per-member mode nor connection status changes a team's selection.
export function reviewChoices(svc: ManagedMcpService): string[][] {
  const names = new Set([
    ...svc.toolGroups?.flatMap(group => group.tools) ?? [],
    ...svc.bundle?.tools ?? [], ...svc.bundle?.writes ?? [],
  ].filter(name => /^[a-zA-Z0-9_.-]{1,128}$/.test(name) && !/_(call|describe|help)$/i.test(name) && !svc.flatcodeDeniedTools?.includes(name)));
  const choices: string[][] = [];
  if (svc.service === "jira") {
    for (const pair of jiraPairs) {
      if (!pair.every(name => names.has(name))) continue;
      choices.push(pair);
      for (const name of pair) names.delete(name);
    }
  }
  for (const name of names) choices.push([name]);
  return choices.sort(([a], [b]) => a.localeCompare(b));
}

export function resolveReviews(service: string, tools: string[]): string[] | null {
  const svc = getManagedMcpService(service);
  if (!svc) return null;
  const selected = new Set(tools);
  const expanded = reviewChoices(svc).filter(names => names.some(name => selected.has(name))).flat();
  if (!tools.every(name => expanded.includes(name))) return null;
  return expanded.sort();
}

// No rows means off. An unreadable or obsolete policy is not an empty policy:
// require review for every tool on that service until an admin repairs it.
function policy(crateId: string | null | undefined, service: string) {
  if (!crateId || crateId === "personal") return [];
  const reviews = schema.flatCrateToolReviews;
  try {
    const rows = db.select({ tool: reviews.tool }).from(reviews)
      .where(and(eq(reviews.crateId, crateId), eq(reviews.service, service))).all();
    return rows.length ? resolveReviews(service, rows.map(row => row.tool)) : [];
  } catch (error) {
    reportFailure("Could not read FlatCrate tool reviews", error);
    return null;
  }
}

export function requiresApproval(crateId: string | null | undefined, service: string, tool: string): boolean {
  return policy(crateId, service)?.includes(tool) ?? true;
}

export function approvalTools(crateId: string | null | undefined, service: string): string[] {
  const tools = policy(crateId, service);
  if (tools) return tools;
  const svc = getManagedMcpService(service);
  if (!svc) throw new Error("No registered catalog for this FlatCrate review policy.");
  return reviewChoices(svc).flat().sort();
}
