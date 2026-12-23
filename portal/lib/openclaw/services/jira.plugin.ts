import { registerManagedMcpService } from "../managed-mcp";
import { jiraOAuth } from "@/lib/credentials/jira-oauth";
import {
  jiraBinding,
  jiraOrigin,
  setJiraCredential,
  readJiraStatus,
  deleteJiraCredential,
} from "@/lib/credentials/jira";
import { executeJiraApproval } from "./jira/execute";
import { z } from "zod";
import { providerJson } from "./provider-api";

registerManagedMcpService({
  service: "jira",
  label: "Atlassian (Jira & Confluence Cloud)",
  emoji: "🟦",
  prefix: "jira-",
  capabilityScope: "jira.token",
  entryEnvVar: "FLATCLAW_JIRA_MCP_ENTRY",
  flatcodeDeniedTools: ["attach_file_to_issue", "download_attachment", "jira_request"],
  // Keep blocking old filesystem-capable builds during rolling upgrades.
  flatcodeDeniedArguments: ["attachments", "attachments_base64", "local_path", "out_path", "content_file"],
  description:
    "Use Jira and Confluence on one Atlassian Cloud site. Your team can require review for individual tools.",
  // Tool inventory (mirrors mcp/public/atlassian/src/tools/*). Surfaced as per-user Tool
  // Access toggles → native tools.deny. Runs in verbose/full mode (real tools
  // exposed), so per-tool denial takes effect.
  toolGroups: [
    {
      id: "issues",
      label: "Issues & search",
      description: "Read, search, create, update, transition issues + links.",
      tools: [
        "get_issue", "search_issues", "create_issue", "update_issue",
        "transition_issue", "list_transitions", "assign_issue",
        "approximate_issue_count", "get_issue_type_fields",
        "create_issue_link", "list_issue_links", "list_link_types",
        "jira_get_issue", "jira_search", "jira_create_issue", "jira_update_issue", "jira_assign_issue",
        "jira_get_transitions", "jira_transition_issue", "jira_create_issue_link", "jira_get_link_types",
        "jira_batch_get_changelogs", "jira_get_issue_dates", "jira_get_issue_watchers", "jira_add_watcher",
      ],
    },
    {
      id: "comments",
      label: "Comments & worklogs",
      description: "Issue comments and worklog entries.",
      tools: ["add_comment", "list_comments", "add_worklog", "jira_add_comment", "jira_edit_comment", "jira_get_worklog", "jira_add_worklog"],
    },
    {
      id: "projects",
      label: "Projects",
      description: "Project metadata, components, issue types, statuses, versions.",
      tools: [
        "get_project", "list_projects", "list_project_components",
        "list_project_issue_types", "list_project_statuses", "list_project_versions",
        "jira_get_all_projects", "jira_search_projects", "jira_get_project_components", "jira_get_project_issues",
        "jira_get_project_issue_types", "jira_get_project_versions",
      ],
    },
    {
      id: "users",
      label: "Users",
      description: "User lookups.",
      tools: ["myself", "search_users", "list_assignable_users", "lookup_user_by_email", "jira_search_assignable_users", "jira_get_user_profile"],
    },
    {
      id: "attachments",
      label: "Attachments",
      description: "Issue attachment metadata, inline images and approved deletion.",
      tools: [
        "jira_get_issue_images", "list_issue_attachments", "download_attachment",
        "delete_attachment", "get_attachment_metadata",
      ],
    },
    {
      id: "fields", label: "Jira fields", description: "Issue field definitions, options and creation requirements.",
      tools: ["jira_search_fields", "jira_get_create_fields", "jira_get_field_options"],
    },
    {
      id: "agile", label: "Boards & sprints", description: "Jira Software boards, sprints and their issues.",
      tools: ["jira_get_agile_boards", "jira_get_board_issues", "jira_get_sprint_issues", "jira_get_sprints_from_board"],
    },
    {
      id: "confluence_pages", label: "Confluence pages", description: "Search, navigate, compare and edit pages.",
      tools: ["confluence_search", "confluence_get_page", "confluence_get_page_history", "confluence_get_page_diff",
        "confluence_get_page_children", "confluence_get_space_page_tree", "confluence_create_page",
        "confluence_update_page", "confluence_update_page_section"],
    },
    {
      id: "confluence_collaboration", label: "Confluence collaboration", description: "Users, labels, comments and replies.",
      tools: ["confluence_search_user", "confluence_get_labels", "confluence_add_label", "confluence_get_comments",
        "confluence_add_comment", "confluence_reply_to_comment"],
    },
    {
      id: "confluence_attachments", label: "Confluence attachments", description: "Attachment metadata and inline images.",
      tools: ["confluence_get_attachments", "confluence_get_page_images"],
    },
  ],
  buildExtraEnv: () => {
    const toolset = process.env.FLATCLAW_JIRA_MCP_TOOLSET ?? "full";
    const mode = process.env.FLATCLAW_JIRA_MCP_MODE ?? "verbose";
    // Legacy processes use this list; current builds cannot disable approval.
    const approvalTools = ["create_issue", "update_issue", "assign_issue", "transition_issue", "create_issue_link",
      "add_comment", "add_worklog", "delete_attachment", "attach_file_to_issue", "jira_request",
      process.env.FLATCLAW_JIRA_APPROVAL_TOOLS].filter(Boolean).join(",");
    return {
      JIRA_MCP_TOOLSET: toolset,
      JIRA_MCP_MODE: mode.toLowerCase() === "off" ? "off" : "verbose",
      JIRA_APPROVAL_TOOLS: approvalTools,
    };
  },
  executeApproval: executeJiraApproval,
  browserAuth: jiraOAuth,
  auth: {
    kind: "form",
    fields: [
      {
        name: "workspaceUrl",
        label: "Workspace URL",
        placeholder: "https://example.atlassian.net",
        type: "url",
        required: true,
        help: "Your Atlassian site URL without /jira or /wiki, for example https://example.atlassian.net.",
      },
      {
        name: "email",
        label: "Atlassian account email",
        placeholder: "you@example.com",
        type: "text",
        required: true,
        help: "The email tied to the Atlassian account that generated the API token. Used as the Basic-auth username.",
      },
      {
        name: "apiToken",
        label: "API token",
        type: "secret",
        required: true,
        help: "Use an existing site API token. This form does not support tokens requiring a cloud ID.",
      },
    ],
  },
  async setCredential(userId, payload) {
    const workspaceUrl = jiraOrigin(z.string().trim().parse(payload.workspaceUrl));
    const email = z.string().trim().max(254).pipe(z.email()).parse(payload.email);
    const apiToken = z.string().trim().regex(/^[\x21-\x7e]{8,4096}$/).parse(payload.apiToken);
    const previous = jiraBinding(userId);
    const basic = Buffer.from(`${email}:${apiToken}`).toString("base64");
    const profile = await providerJson(new URL("/rest/api/3/myself", workspaceUrl), {
      headers: { Authorization: `Basic ${basic}`, Accept: "application/json" },
    }, apiToken);
    if (!profile.accountId || profile.active !== true) throw new Error("Inactive Jira account");
    await setJiraCredential(userId, { workspaceUrl, email, apiToken }, previous);
  },
  readStatus: readJiraStatus,
  deleteCredential: deleteJiraCredential,
});
