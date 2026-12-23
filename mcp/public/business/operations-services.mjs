import { bool, choice, get, id, int, raw, service, text, write } from "./operations.mjs";

const title = { ...text("Single line of plain text, without links", 200), pattern: "^(?!\\s*$)(?!.*//)[^<>\\x00-\\x1f]+$" };
const note = (description, length = 2000) => ({
  ...text(description, length), pattern: "^(?!\\s*$)(?![\\s\\S]*(?://|\\]\\())[^<>\\x00-\\x08\\x0b\\x0c\\x0e-\\x1f]+$",
});
const limit = int(1, 50);
const direction = choice("desc", "asc");

const incidentId = { ...id, description: "Full incident_id from an update or follow-up, not INC-123", examples: ["01FCNDV6P870EA6S7TK1DSYD5H"] };
const incidentPage = { "page_size?": limit, "after?": { ...id, description: "pagination_meta.after from the previous page" } };
const workFilters = {
  ...incidentPage, "incident_id?": incidentId, "incident_mode?": choice("standard", "retrospective", "test", "tutorial", "stream"),
  "updated_at[gte]?": { ...text("Updated on or after YYYY-MM-DD", 10), pattern: "^\\d{4}-\\d{2}-\\d{2}$", examples: ["2026-01-01"] },
};
const followUp = { title, "description?": note("Follow-up details without links") };
const editIncident = "/v2/incidents/{incidentId}/actions/edit";
const postmortem = "/v1/postmortem_documents/{documentId}";

const incident = service({
  id: "incident_io", name: "incident.io", category: "Cloud & operations", base: "https://api.incident.io",
  url: "https://app.incident.io/~/settings/api-keys", verify: "/v1/identity",
  help: "Create a key with incidents.view and actions.view. Add catalog_entries.view for teams and read access to incident settings as needed. Grant only the edits you need: incidents.update_name, incidents.update_summary, follow_ups.create, follow_ups.update, in_app_postmortems.import or in_app_postmortems.update_status.",
  description: "Review incident updates, participants, tasks and postmortem progress. Clarify incident summaries, track follow-ups and prepare in-app postmortems for review.",
}, [
  // Full incident records can contain conference credentials in call_url. Discover IDs from updates instead.
  get("list_incident_updates", "Find incident IDs, responder updates and changes in status or severity, optionally for one incident.", "/v2/incident_updates", {
    ...incidentPage, "incident_id?": incidentId,
  }),
  get("list_related_incidents", "Find the names and references of incidents related to one incident.", "/v1/incident_relationships", {
    incident_id: incidentId, ...incidentPage,
  }),
  get("list_incident_participants", "Identify responders and observers on one incident.", "/v2/incident_participants", { incident_id: incidentId }),
  get("list_incident_timeline", "Review curated timeline items for one incident and its streams, oldest first.", "/v2/incident_timeline_items", {
    incident_id: incidentId, ...incidentPage,
  }),
  get("list_action_items", "Find responder tasks by incident, mode or update date.", "/v3/actions", workFilters),
  get("get_action_item", "Check the assignee and completion status of one responder task.", "/v3/actions/{actionId}"),
  get("list_follow_ups", "Find post-incident follow-ups by incident, team, mode or update date.", "/v3/follow_ups", {
    ...workFilters, "assignee_team_id?": id,
  }),
  get("get_follow_up", "Check one follow-up's current title, status and owner before editing.", "/v3/follow_ups/{followUpId}"),
  get("list_postmortems", "Find postmortem titles, IDs and review states without fetching document contents.", "/v1/postmortem_documents", {
    ...incidentPage, "incident_id?": incidentId, "sort_by?": choice("created_at_newest_first", "created_at_oldest_first"),
  }),
  get("get_postmortem", "Review one postmortem's metadata, editors and status, not its contents.", postmortem),
  get("list_teams", "Find team IDs and members for follow-up ownership.", "/v3/teams", incidentPage),
  get("list_incident_types", "Review incident types, owning teams and triage defaults.", "/v1/incident_types"),
  get("list_incident_statuses", "Map incident statuses to lifecycle categories.", "/v1/incident_statuses"),
  get("list_severities", "Compare incident severity definitions and ranks.", "/v1/severities"),
  write("rename_incident", "Change only an incident's name without requesting a channel notification.", "POST", editIncident, {
    incidentId, name: title,
  }, ({ name }) => ({ incident: { name }, notify_incident_channel: false })),
  write("update_incident_summary", "Replace an incident summary without changing status or requesting a channel notification.", "POST", editIncident, {
    incidentId, summary: note("New incident summary without links", 4000),
  }, ({ summary }) => ({ incident: { summary }, notify_incident_channel: false })),
  write("create_follow_up", "Record one follow-up on an incident without opening an external issue.", "POST", "/v3/follow_ups", {
    incident_id: incidentId, ...followUp,
  }),
  write("update_follow_up", "Edit or complete one follow-up. Supply the current title or status to preserve it.", "PUT", "/v3/follow_ups/{followUpId}", {
    ...followUp, status: choice("outstanding", "completed"),
  }),
  write("create_postmortem", "Create an in-app postmortem from a draft. It becomes the main document if none exists.", "POST",
    "/v2/incidents/{incidentId}/actions/import_postmortem_document", {
      incidentId, title, content: note("Postmortem draft in Markdown without links, images or HTML", 16000),
    }),
  write("set_postmortem_review_status", "Move one in-app postmortem into review or back to work in progress.", "PUT", postmortem, {
    status: choice("in_review", "in_progress"),
  }),
]);

const bugId = { ...text("BugSnag resource ID", 24), pattern: "^[0-9a-fA-F]{24}$", examples: ["515fb9337c1074f6fd000003"] };
const bugProject = "/projects/{projectId}";
const bugError = `${bugProject}/errors/{errorId}`;
const bugKeys = { projectId: bugId, errorId: bugId };
const bugPage = { "per_page?": limit };
const bugCursor = { ...text("nextCursor from the previous page with the same filters", 1024), pattern: "^[A-Za-z0-9_+.-][A-Za-z0-9_+./=-]*$" };
const releaseStage = { ...text("Release stage name", 100), examples: ["production"] };
const bugWindow = { "since?": choice("1h", "6h", "1d", "7d", "14d", "30d"), "releaseStage?": releaseStage };
const bugTrends = { ...bugWindow, "buckets_count?": limit };
const bugComment = note("Comment text without links");

// The Data Access API expects a type/value pair per field, not a JSON filters parameter.
function bugQuery({ projectId, errorId, since, releaseStage, status, assigneeId, ...query }) {
  for (const [field, value] of [["event.since", since], ["app.release_stage", releaseStage], ["error.status", status], ["error.assigned_to", assigneeId]]) {
    if (value === undefined) continue;
    query[`filters[${field}][][type]`] = "eq";
    query[`filters[${field}][][value]`] = value;
  }
  return query;
}

const bugsnag = service({
  id: "bugsnag", name: "Bugsnag", category: "Engineering", base: "https://api.bugsnag.com",
  url: "https://developer.smartbear.com/bugsnag/docs/data-access-authentication", verify: "/user/organizations?per_page=1",
  headers: { Authorization: "token {token}", "X-Version": "2" },
  help: "For app.bugsnag.com, use My account > Personal auth tokens, not a project notifier or upload key. Use an account limited to the projects you need, with error triage and commenting rights only for changes.",
  description: "Triage grouped errors using trends, release stability and feature flag impact. Assign, comment, change severity or mark a fix without reading individual events or stack traces.",
}, [
  // These discovery responses include api_key and upload_api_key. Keep request.mjs's recursive redaction on both.
  get("list_organizations", "Find the organizations available to the current user.", "/user/organizations?per_page=20", bugPage),
  get("list_projects", "Find project IDs and open error counts by organization and project name.", "/organizations/{organizationId}/projects?per_page=20", {
    organizationId: bugId, ...bugPage, "q?": text("Project name", 100), "sort?": choice("name", "created_at"), "direction?": direction,
  }),
  get("list_teams", "Find team IDs for assigning an error.", "/organizations/{organizationId}/teams", {
    organizationId: bugId, ...bugPage, "q?": text("Team name", 100), "offset?": bugCursor,
  }),
  get("list_project_collaborators", "Find collaborator IDs with access to the project before assigning an error.", `${bugProject}/collaborators`, {
    projectId: bugId, ...bugPage,
  }),
  get("list_errors", "Rank grouped errors by recency or impact. Filter by status, collaborator, release stage and lookback.", `${bugProject}/errors?per_page=15`, {
    projectId: bugId, ...bugPage, ...bugWindow, "offset?": bugCursor, "assigneeId?": bugId,
    "status?": choice("open", "for_review", "fixed", "snoozed", "ignored"), "sort?": choice("last_seen", "first_seen", "events", "users"),
    "direction?": direction, "histogram?": choice("two_week", "dynamic"),
  }, bugQuery),
  get("get_error", "Check one grouped error's severity, assignment, status and affected user count.", bugError, { ...bugKeys, ...bugWindow }, bugQuery),
  get("list_error_comments", "Read the discussion of a grouped error in creation order or newest first.", `${bugError}/comments`, {
    ...bugKeys, ...bugPage, "offset?": int(0, 10000), "direction?": direction,
  }),
  get("get_error_trends", "Compare occurrence counts for one error over time.", `${bugError}/trends?buckets_count=14`, { ...bugKeys, ...bugTrends }, bugQuery),
  get("get_project_trends", "Compare project-wide error counts by release stage and lookback.", `${bugProject}/trends?buckets_count=14`, {
    projectId: bugId, ...bugTrends,
  }, bugQuery),
  get("get_stability_trend", "Review 30 days of unhandled sessions for the primary release stage.", `${bugProject}/stability_trend`, { projectId: bugId }),
  get("list_release_groups", "Compare release versions and session counts in one release stage.", `${bugProject}/release_groups`, {
    projectId: bugId, release_stage_name: releaseStage, ...bugPage, "top_only?": bool, "visible_only?": bool,
    "page_token?": bugCursor,
  }),
  get("get_release_group", "Inspect the first release, revision and stability counts of one version group.", "/release_groups/{releaseGroupId}", { releaseGroupId: bugId }),
  get("list_feature_flags", "Search observed flags by release stage, name and first appearance.", `${bugProject}/feature_flags`, {
    projectId: bugId, release_stage_name: releaseStage, ...bugPage, "q?": text("Flag name", 100), "first_seen?": choice("all", "this_week", "today"),
    "include_inactive?": bool, "sort?": choice("name", "first_seen"), "direction?": direction,
  }),
  get("get_flag_error_overview", "Check total and exclusive error counts for an observed flag.", `${bugProject}/feature_flags/{flagId}/error_overview`, {
    projectId: bugId, flagId: bugId, release_stage_name: releaseStage,
  }),
  write("assign_error", "Assign one grouped error to a team or an active project collaborator. An ineligible collaborator can clear the assignment.", "PATCH", bugError, {
    ...bugKeys, assigneeType: choice("collaborator", "team"), assigneeId: bugId,
  }, ({ assigneeType, assigneeId }) => ({ operation: "assign", [assigneeType === "team" ? "assigned_team_id" : "assigned_collaborator_id"]: assigneeId })),
  write("set_error_severity", "Override the displayed severity of one grouped error.", "PATCH", bugError, {
    ...bugKeys, severity: choice("error", "warning", "info"),
  }, ({ severity }) => ({ operation: "override_severity", severity })),
  write("set_error_status", "Mark one grouped error fixed or reopen it.", "PATCH", bugError, {
    ...bugKeys, status: choice("fixed", "open"),
  }, ({ status }) => ({ operation: status === "fixed" ? "fix" : "open" })),
  write("comment_error", "Add a triage comment to one grouped error.", "POST", `${bugError}/comments`, { ...bugKeys, message: bugComment }),
  write("edit_error_comment", "Revise one of your own comments by comment ID.", "PATCH", "/comments/{commentId}", { commentId: bugId, message: bugComment }),
]);

const ldKey = { ...text("Resource key", 256), pattern: "^[A-Za-z0-9_-][A-Za-z0-9_.-]*$" };
const ldProject = "/projects/{projectKey}";
const ldFlag = "/flags/{projectKey}/{flagKey}";
const ldView = `${ldProject}/views/{viewKey}`;
const flagKeys = { projectKey: ldKey, flagKey: ldKey };
const viewKeys = { projectKey: ldKey, viewKey: ldKey };
const ldPage = { "limit?": limit, "offset?": int(0, 100000) };
const ldSearch = { ...ldPage, "query?": { ...text("Part of a name or key", 100), pattern: "^[A-Za-z0-9_. -]+$" } };
const rename = ({ name }) => [{ op: "replace", path: "/name", value: name }];

// Only the schema's individual terms can enter the comma-delimited filter grammar.
function ldQuery({ projectKey, limit, offset, sort, ...terms }) {
  const filter = Object.entries(terms).map(([field, value]) => `${field}:${value}`).join(",");
  return { limit, offset, sort, filter: filter || undefined };
}

const launchdarkly = service({
  id: "launchdarkly", name: "LaunchDarkly", category: "Engineering", base: "https://app.launchdarkly.com/api/v2",
  url: "https://app.launchdarkly.com/settings/authorization", verify: "/projects?limit=1",
  headers: { ...raw, "LD-API-Version": "20240415" },
  help: "Use a US commercial personal or service REST access token, not an SDK or mobile key. Scope reads to the intended projects. For edits allow only flag name/description, project name or view metadata actions, not targeting.",
  description: "Find flags by owner, lifecycle and tag, check usage and archive readiness, and organize project views. Edit display names and descriptions without changing flag keys, targeting or rollouts.",
}, [
  // Pin the API version above and never expand project environments (apiKey/mobileKey) or request full flag configurations.
  get("list_projects", "Find projects by name, key or a single tag.", "/projects", {
    ...ldSearch, "tags?": ldKey, "sort?": choice("name", "-name", "createdOn", "-createdOn"),
  }, ldQuery),
  get("get_project", "Inspect project metadata without expanding environments.", ldProject, { projectKey: ldKey }),
  get("list_flags", "Search flag summaries by name or key, tag, lifecycle, type and maintaining team. Includes archive readiness.",
    "/flags/{projectKey}?summary=true&expand=archiveChecks&limit=15", {
      projectKey: ldKey, ...ldSearch, "tags?": ldKey, "state?": choice("live", "deprecated", "archived"),
      "type?": choice("temporary", "permanent"), "maintainerTeamKey?": ldKey, "sort?": choice("name", "-name", "key", "creationDate", "-creationDate"),
    }, ldQuery),
  get("get_flag_status", "Check usage status and last requests for one flag across environments or in one named environment.",
    "/flag-status/{projectKey}/{flagKey}", { ...flagKeys, "env?": ldKey }),
  get("get_flag_defaults", "Check project defaults for creating flags without reading targeting rules.", `${ldProject}/flag-defaults`, { projectKey: ldKey }),
  get("list_tags", "Look up tags by prefix and resource kind.", "/tags?limit=25", {
    ...ldPage, "pre?": ldKey, "kind?": choice("flag", "project", "view", "metric", "segment"),
  }),
  get("list_context_kinds", "Find the project's context kinds and descriptions, not individual contexts.", `${ldProject}/context-kinds`, { projectKey: ldKey }),
  get("list_teams", "Find maintaining teams by name or key.", "/teams", {
    ...ldSearch, "sort?": choice("name", "-name", "memberCount", "-memberCount"),
  }, ldQuery),
  get("get_team", "Review a maintaining team's description and member count.", "/teams/{teamKey}?expand=members", { teamKey: ldKey }),
  get("list_team_maintainers", "Identify the maintainers of a team by team key.", "/teams/{teamKey}/maintainers?limit=20", { teamKey: ldKey, ...ldPage }),
  get("list_views", "Browse named views in a project.", `${ldProject}/views?limit=20`, { projectKey: ldKey, ...ldPage, "sort?": choice("key", "name", "updatedAt") }),
  get("get_view", "Review one view's metadata without expanding its resources.", ldView, viewKeys),
  get("list_view_flags", "Find linked flag keys in a view, optionally by key substring.", `${ldView}/linked/flags?limit=20`, {
    ...viewKeys, ...ldSearch, "sort?": choice("linkedAt", "name"),
  }),
  get("list_flag_views", "Find the project views containing a specific feature flag.", `${ldProject}/view-associations/flags/{flagKey}?limit=20`, {
    ...flagKeys, ...ldPage,
  }),
  write("rename_flag", "Change only a flag's display name, not its key.", "PATCH", ldFlag, { ...flagKeys, name: title }, rename),
  write("update_flag_description", "Document a flag's purpose without changing any variation or targeting rule.", "PATCH", ldFlag, {
    ...flagKeys, description: note("New flag description without links"),
  }, ({ description }) => [{ op: "replace", path: "/description", value: description }]),
  write("rename_project", "Change only the project's display name, keeping its key.", "PATCH", ldProject, { projectKey: ldKey, name: title }, rename),
  write("create_view", "Create an empty project view without associating any flags or segments.", "POST", `${ldProject}/views`, {
    projectKey: ldKey, key: { ...text("Unique lowercase view key", 64), pattern: "^[a-z0-9][a-z0-9_-]*$" },
    name: title, "description?": note("View description without links"),
  }),
  write("update_view_details", "Revise a view's description and optionally its name without changing resource associations.", "PATCH", ldView, {
    ...viewKeys, description: note("New view description without links"), "name?": title,
  }),
]);

export default [incident, bugsnag, launchdarkly];
