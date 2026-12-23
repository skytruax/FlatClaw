import { choice, get, int, list, service, text, write } from "./operations.mjs";

const guid = { type: "string", pattern: "^[a-fA-F0-9]{8}(-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}$",
  examples: ["11111111-2222-4333-a444-555555555555"] };
const name = text("Name", 150);
const skip = { "limit?": int(1, 50), "skip?": int(0, 1000000) };
const paging = ({ limit = 25, skip }) => ({ $top: limit, $skip: skip });
const group = "/groups/{workspaceId}";
const workspace = { workspaceId: guid };
const report = { ...workspace, reportId: guid };
const dashboard = { ...workspace, dashboardId: guid };
const dataset = { ...workspace, datasetId: guid };
const dataflow = { ...workspace, dataflowId: guid };
const refresh = () => ({ notifyOption: "NoNotification" });
const powerbi = service({
  id: "powerbi", name: "Microsoft Power BI", category: "Analytics", base: "https://api.powerbi.com/v1.0/myorg",
  url: "https://learn.microsoft.com/rest/api/power-bi/", verify: "/groups?$top=1",
  description: "Review workspaces, reports, dashboards, semantic models and refresh history. Clone reports and tiles or request a refresh.",
  help: "Use a delegated Power BI token, not a Graph token. Include Workspace.Read.All and the required Report, Dashboard, Dataset or Dataflow read scopes. Changes need the relevant ReadWrite scope and workspace access. Refreshes consume capacity. Renew expired tokens.",
}, [
  get("list_workspaces", "Find accessible workspaces and IDs.", "/groups", skip, paging),
  get("list_reports", "List reports in a workspace.", `${group}/reports`, workspace),
  get("get_report", "Read a report and its associated semantic model ID.", `${group}/reports/{reportId}`, report),
  get("list_report_pages", "Find report page names and display order.", `${group}/reports/{reportId}/pages`, report),
  get("list_dashboards", "List workspace dashboards.", `${group}/dashboards`, workspace),
  get("list_tiles", "List dashboard tiles and their related report IDs.", `${group}/dashboards/{dashboardId}/tiles`, dashboard),
  get("list_datasets", "Find semantic models and their refresh capabilities.", `${group}/datasets`, workspace),
  get("get_refresh_history", "Review recent dataset refresh results.", `${group}/datasets/{datasetId}/refreshes`,
    { ...dataset, "limit?": int(1, 50) }, ({ limit = 10 }) => ({ $top: limit })),
  get("get_refresh_schedule", "Read the scheduled refresh window for a dataset.", `${group}/datasets/{datasetId}/refreshSchedule`, dataset),
  get("list_dataflows", "Find workspace dataflows.", `${group}/dataflows`, workspace),
  get("list_dataflow_transactions", "Check refresh transactions for one dataflow.", `${group}/dataflows/{dataflowId}/transactions`, dataflow),
  get("list_apps", "List installed Power BI apps.", "/apps"),
  get("list_app_reports", "Find reports provided by one installed app.", "/apps/{appId}/reports", { appId: guid }),
  write("create_dashboard", "Create an empty dashboard in one workspace.", "POST", `${group}/dashboards`, { ...workspace, name }),
  write("clone_report", "Copy a report in its current workspace with the same model.", "POST", `${group}/reports/{reportId}/Clone`,
    { ...report, name }, ({ name, workspaceId }) => ({ name, targetWorkspaceId: workspaceId })),
  write("clone_tile", "Copy a dashboard tile within the same workspace.", "POST", `${group}/dashboards/{dashboardId}/tiles/{tileId}/Clone`,
    { ...dashboard, tileId: guid, targetDashboardId: guid }, ({ workspaceId, targetDashboardId }) => ({ targetDashboardId, targetWorkspaceId: workspaceId })),
  write("refresh_dataset", "Request a dataset refresh. Check history for completion.", "POST", `${group}/datasets/{datasetId}/refreshes`, dataset, refresh),
  write("refresh_dataflow", "Request a dataflow refresh. Check transactions for completion.", "POST", `${group}/dataflows/{dataflowId}/refreshes`, dataflow, refresh),
]);

const org = { organization: { ...text("Azure DevOps organization slug", 50), pattern: "^[A-Za-z0-9][A-Za-z0-9-]*$" } };
const project = { ...org, projectId: guid };
const api = "/{organization}/{projectId}/_apis";
const wit = `${api}/wit`;
const item = `${wit}/workitems/{workItemId}`;
const task = { ...project, workItemId: int() };
const repo = { ...project, repositoryId: guid };
const pull = { ...repo, pullRequestId: int() };
const pulls = `${api}/git/repositories/{repositoryId}/pullrequests`;
const threads = `${pulls}/{pullRequestId}/threads`;
const version = "?api-version=7.1";
const workFields = "System.Id,System.Title,System.WorkItemType,System.State,System.AssignedTo,System.IterationPath,System.ChangedDate";
const plain = (description, max = 255) => ({ ...text(description, max), pattern: "^(?![\\s\\S]*://)[^<>\\x00]+$" });
const title = plain("Work item title");
const comment = plain("Plain text comment", 4000);
const jsonPatch = { headers: { "Content-Type": "application/json-patch+json" } };
const setField = (field, value) => ({ op: "add", path: `/fields/System.${field}`, value });
const revision = { revision: { ...int(), description: "Current work item rev from get_work_item" } };
const update = (rev, field, value) => [{ op: "test", path: "/rev", value: rev }, setField(field, value)];
const azure = service({
  id: "azure_devops", name: "Azure DevOps", category: "Development", base: "https://dev.azure.com",
  url: "https://learn.microsoft.com/azure/devops/integrate/get-started/authentication/entra",
  description: "Browse projects, work items and pull requests. Create and update tasks, comment on work items and join code reviews.",
  help: "Use a Microsoft Entra bearer token for Azure DevOps, not Graph or a PAT. Access follows your organization and project permissions. Supply the organization slug and use project IDs from list_projects. Verification occurs on first use.",
}, [
  get("list_projects", "List accessible projects by organization slug.", `/{organization}/_apis/projects${version}`, { ...org, ...skip }, paging),
  get("list_work_item_types", "Check available types and states for a project's process.", `${wit}/workitemtypes${version}`, project),
  get("list_queries", "List saved work item queries and folders.", `${wit}/queries${version}&$depth=2`, project),
  get("run_saved_query", "Return work item references from an existing saved query by ID.", `${api}/wiql/{queryId}${version}&$top=50`,
    { ...project, queryId: guid }),
  get("get_work_item", "Read the work item summary, state and revision number.", `${item}${version}&fields=${workFields}`, task),
  get("list_work_items", "Read summaries for up to 25 known work item IDs.", `${wit}/workitems${version}&fields=${workFields}`,
    { ...project, ids: list(int(), 25) }, ({ ids }) => ({ ids: ids.join(",") })),
  get("list_work_item_comments", "Read one page of comments on a work item.", `${item}/comments?api-version=7.1-preview.4&$top=25`,
    { ...task, "continuationToken?": text("Continuation token from the previous response", 2048) }),
  get("list_repositories", "Find repositories by project.", `${api}/git/repositories${version}`, project),
  get("list_pull_requests", "Browse pull requests in a repository.", `${pulls}${version}`, { ...repo, ...skip, "status?": choice("active", "completed", "abandoned", "all") },
    args => ({ ...paging(args), "searchCriteria.status": args.status })),
  get("get_pull_request", "Inspect a pull request and its reviewers.", `${pulls}/{pullRequestId}${version}`, pull),
  get("list_review_threads", "Review discussions on a pull request.", `${threads}${version}`, pull),
  get("list_review_comments", "Read one review thread.", `${threads}/{threadId}/comments${version}`, { ...pull, threadId: int() }),
  write("create_work_item", "Create a work item of a type supported by your process.", "POST", `${wit}/workitems/\${type}${version}`,
    { ...project, type: choice("Task", "Bug", "Issue", "Feature", "Epic"), title }, ({ title }) => [setField("Title", title)], jsonPatch),
  write("rename_work_item", "Replace a work item title if its revision is unchanged.", "PATCH", `${item}${version}`,
    { ...task, ...revision, title }, ({ revision, title }) => update(revision, "Title", title), jsonPatch),
  write("change_work_item_state", "Change a work item's workflow state using the current revision.", "PATCH", `${item}${version}`,
    { ...task, ...revision, state: plain("State supported by the project process", 80) }, ({ revision, state }) => update(revision, "State", state), jsonPatch),
  write("comment_work_item", "Add a comment to one work item.", "POST", `${item}/comments?api-version=7.0-preview.3`, { ...task, text: comment }),
  write("start_review_thread", "Start a discussion on a pull request without voting or merging.", "POST", `${threads}${version}`,
    { ...pull, content: comment }, ({ content }) => ({ comments: [{ parentCommentId: 0, content, commentType: 1 }], status: 1 })),
  write("reply_to_review", "Reply to a comment in an existing review thread.", "POST", `${threads}/{threadId}/comments${version}`,
    { ...pull, threadId: int(), parentCommentId: int(), content: comment }, ({ parentCommentId, content }) => ({ parentCommentId, content, commentType: 1 })),
]);

const page = "/pages/{pageId}";
const incident = `${page}/incidents/{incidentId}`;
const component = `${page}/components/{componentId}`;
const pagination = { "page?": int(1, 10000), "per_page?": int(1, 50) };
const incidentText = plain("Customer-facing status update", 4000);
const statuspage = service({
  id: "statuspage", name: "Atlassian Statuspage", category: "Operations", base: "https://api.statuspage.io/v1",
  url: "https://developer.statuspage.io/", verify: "/pages", headers: { Authorization: "OAuth {token}" },
  description: "Inspect incident history, scheduled maintenance and uptime. Update page components and incidents or draft a postmortem.",
  help: "Enter a Statuspage management API key for the intended account. Use a restricted operator. Incident updates are visible on the status page even with subscriber notifications turned off.",
}, [
  get("list_pages", "Find status pages and page IDs.", "/pages"),
  get("list_components", "List service components on a page.", `${page}/components`, pagination),
  get("get_component", "Inspect current component health.", component),
  get("get_component_uptime", "Review component uptime without related events.", `${component}/uptime?skip_related_events=true`),
  get("list_incidents", "Search incidents by keyword.", `${page}/incidents`, { "q?": text("Search terms"), "page?": int(), "limit?": int(1, 50) }),
  get("get_incident", "Read the incident timeline and impact.", incident),
  get("list_open_incidents", "Find unresolved incidents.", `${page}/incidents/unresolved`),
  get("list_scheduled_maintenance", "Review scheduled maintenance windows.", `${page}/incidents/scheduled`),
  get("list_active_maintenance", "Review maintenance in progress.", `${page}/incidents/active_maintenance`),
  get("get_postmortem", "Read a postmortem for one incident.", `${incident}/postmortem`),
  write("create_component", "Add a component to the status page.", "POST", `${page}/components`,
    { name, "description?": plain("Description", 1000) }, ({ name, description }) => ({ component: { name, description } })),
  write("set_component_status", "Change the displayed health of a component.", "PATCH", component,
    { status: choice("operational", "degraded_performance", "partial_outage", "major_outage", "under_maintenance") }, ({ status }) => ({ component: { status } })),
  write("create_incident", "Publish an investigating incident without subscriber notifications.", "POST", `${page}/incidents`,
    { name, body: incidentText }, ({ name, body }) => ({ incident: { name, body, status: "investigating", deliver_notifications: false } })),
  write("update_incident", "Publish an incident update without subscriber notifications.", "PATCH", incident,
    { status: choice("investigating", "identified", "monitoring", "resolved"), body: incidentText },
    ({ status, body }) => ({ incident: { status, body, deliver_notifications: false } })),
  write("draft_postmortem", "Save or replace the postmortem draft without publishing.", "PUT", `${incident}/postmortem`,
    { body_draft: plain("Postmortem draft", 10000) }, ({ body_draft }) => ({ postmortem: { body_draft } })),
]);

export default [powerbi, azure, statuspage];
