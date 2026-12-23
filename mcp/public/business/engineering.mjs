import { bool, choice, get, id, int, list, object, readPost, service, text, write } from "./operations.mjs";

const engineering = "Engineering";
const cloud = "Cloud & operations";
const page = { "page?": int(), "per_page?": int(1, 100) };
const cursor = text("Cursor from the previous page", 2048);
const limit = int(1, 100);
const branch = text("Branch name", 255);
const timestamp = {
  ...text("ISO 8601 timestamp with time zone", 35),
  pattern: "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d+)?(?:Z|[+-]\\d{2}:\\d{2})$",
  examples: ["2026-01-01T00:00:00Z"],
};
const sinceUntil = { "since?": timestamp, "until?": timestamp };
const noBody = () => undefined;

const repo = "/repos/{owner}/{repo}";
const issue = `${repo}/issues/{issueNumber}`;
const pull = `${repo}/pulls/{pullNumber}`;
const run = `${repo}/actions/runs/{runId}`;
const state = choice("open", "closed", "all");
const direction = choice("asc", "desc");
const title = text("Title", 250);
const markdown = text("Markdown text", 30000);
const labels = list(text("Label name", 50), 20);
const reviewers = list(id, 15);
const sha = { ...text("Full commit SHA", 40), pattern: "^[0-9a-fA-F]{40}$", examples: ["0123456789abcdef0123456789abcdef01234567"] };

const github = service({
  id: "github", name: "GitHub", category: engineering, base: "https://api.github.com",
  url: "https://github.com/settings/personal-access-tokens", verify: "/user",
  help: "Select repositories on a fine-grained token. Read Issues, Pull requests, Contents, Actions, Checks and Commit statuses as needed. Grant Issues or Pull requests write only for changes.",
  description: "Triage issues, review pull request diffs and checks, trace CI failures and browse releases. Open PRs, request reviews and update discussions without merging or running code.",
}, [
  get("list_repositories", "List your repositories, most recently updated first.", "/user/repos?sort=updated&per_page=15", {
    ...page, "visibility?": choice("all", "public", "private"), "sort?": choice("updated", "created", "pushed", "full_name"), "direction?": direction,
  }),
  get("search_issues", "Search issues and PRs with GitHub qualifiers such as repo:owner/name is:open.", "/search/issues?per_page=15", {
    query: { ...text("GitHub issue search expression", 400), pattern: "\\S" }, ...page, "sort?": choice("created", "updated", "comments"), "order?": direction,
  }, ({ query, ...filters }) => ({ q: query.trim(), ...filters })),
  get("list_pulls", "Find pull requests by state and branch. Defaults to open PRs.", `${repo}/pulls?per_page=10`, {
    ...page, "state?": state, "base?": branch, "head?": text("Author or organization followed by a colon and branch"),
    "sort?": choice("created", "updated", "popularity", "long-running"), "direction?": direction,
  }),
  get("get_repository", "Inspect repository metadata, default branch and issue counts.", repo),
  get("list_branches", "Find branch heads and optionally filter by protection status.", `${repo}/branches`, { ...page, "protected?": bool }),
  get("list_commits", "Trace commits by branch or SHA, author, file path and time range.", `${repo}/commits`, {
    ...page, ...sinceUntil, "sha?": branch, "repoPath?": text("Repository-relative file path"), "author?": id,
  }, ({ owner, repo, repoPath, ...filters }) => ({ ...filters, path: repoPath })),
  get("get_commit", "Read a commit, its stats and a page of changed files by SHA.", `${repo}/commits/{sha}`, page),
  get("list_releases", "Browse release notes, tags and publication status.", `${repo}/releases`, page),
  get("get_latest_release", "Find the latest published, non-prerelease release.", `${repo}/releases/latest`),
  get("list_labels", "Find repository labels for filtering or tagging issues.", `${repo}/labels`, page),
  get("list_milestones", "Browse milestones, due dates and remaining issue counts.", `${repo}/milestones`, { ...page, "state?": state }),
  get("list_issues", "List repository issues, including PRs, by assignment, label or milestone.", `${repo}/issues`, {
    ...page, "state?": state, "assignee?": text("Login, none or *"), "creator?": id, "labels?": text("Comma-separated label names"),
    "milestone?": text("Milestone number, none or *"), "since?": timestamp, "sort?": choice("created", "updated", "comments"), "direction?": direction,
  }),
  get("get_issue", "Read an issue by repository number, including its body and assignments.", issue),
  get("list_issue_comments", "Read the conversation on an issue or PR by number.", `${issue}/comments`, { ...page, "since?": timestamp }),
  get("list_issue_timeline", "Trace issue or PR activity, cross-references and state changes.", `${issue}/timeline`, page),
  get("get_pull", "Inspect PR description, base, head SHA, draft state and mergeability.", pull),
  get("list_pull_files", "Review changed paths, line counts and available patch excerpts.", `${pull}/files`, page),
  get("list_pull_commits", "Trace commits included in a pull request.", `${pull}/commits`, page),
  get("list_reviews", "Check submitted reviews and the commits they reviewed.", `${pull}/reviews`, page),
  get("list_review_comments", "Read inline diff comments and replies, optionally since a timestamp.", `${pull}/comments`, {
    ...page, "since?": timestamp, "sort?": choice("created", "updated"), "direction?": direction,
  }),
  get("list_requested_reviewers", "Find users and teams whose reviews are still pending.", `${pull}/requested_reviewers`),
  get("list_check_runs", "Check CI conclusions on a specific PR head SHA or ref.", `${repo}/commits/{ref}/check-runs`, {
    ...page, "check_name?": text("Check name"), "filter?": choice("latest", "all"), "status?": choice("queued", "in_progress", "completed"),
  }),
  get("get_commit_status", "Check combined legacy commit statuses alongside check runs.", `${repo}/commits/{ref}/status`, page),
  get("list_workflows", "Find Actions workflow IDs, files and state.", `${repo}/actions/workflows`, page),
  get("list_runs", "Find Actions runs by branch, commit, event or result.", `${repo}/actions/runs`, {
    ...page, "branch?": branch, "head_sha?": sha, "actor?": id, "event?": id,
    "status?": choice("queued", "in_progress", "completed", "success", "failure", "cancelled", "skipped", "timed_out", "waiting", "action_required"),
  }),
  get("get_run", "Inspect a workflow run, attempt number, commit and conclusion.", run),
  get("list_run_jobs", "Locate failed jobs and steps on the latest or all attempts, without logs.", `${run}/jobs`, {
    ...page, "filter?": choice("latest", "all"),
  }),
  get("get_job", "Review a job's step names, timings and results.", `${repo}/actions/jobs/{jobId}`),
  write("create_issue", "Open an issue with optional labels, assignees and milestone number.", "POST", `${repo}/issues`, {
    title, "body?": markdown, "labels?": labels, "assignees?": list(id, 10), "milestone?": int(),
  }),
  write("update_issue", "Revise an issue description and optionally its title or milestone.", "PATCH", issue, {
    body: markdown, "title?": title, "milestone?": int(),
  }),
  write("close_issue", "Close an issue with a resolution reason.", "PATCH", issue, {
    state_reason: choice("completed", "not_planned"),
  }, ({ state_reason }) => ({ state: "closed", state_reason })),
  write("reopen_issue", "Reopen a closed issue.", "PATCH", issue, {}, () => ({ state: "open", state_reason: "reopened" })),
  write("add_issue_labels", "Add labels to an issue or PR without removing others.", "POST", `${issue}/labels`, { labels }),
  write("add_assignees", "Add assignees by GitHub login without replacing existing assignees.", "POST", `${issue}/assignees`, { assignees: list(id, 10) }),
  write("comment_issue", "Post a conversation comment on an issue or PR.", "POST", `${issue}/comments`, { body: markdown }),
  write("edit_issue_comment", "Edit an existing conversation comment by comment ID.", "PATCH", `${repo}/issues/comments/{commentId}`, { body: markdown }),
  write("create_pull", "Open a PR between existing branches, optionally as a draft.", "POST", `${repo}/pulls`, {
    title, head: branch, base: branch, "body?": markdown, "draft?": bool,
  }),
  write("update_pull", "Revise a PR description and optionally its title, leaving branches unchanged.", "PATCH", pull, { body: markdown, "title?": title }),
  write("request_review", "Request a PR review from GitHub users by login.", "POST", `${pull}/requested_reviewers`, { reviewers }),
  write("submit_review", "Comment or request changes on the reviewed head SHA. Does not approve or merge.", "POST", `${pull}/reviews`, {
    commit_id: sha, event: choice("COMMENT", "REQUEST_CHANGES"), body: markdown,
  }),
  write("reply_review_comment", "Reply to a top-level PR review comment.", "POST", `${pull}/comments/{commentId}/replies`, { body: markdown }),
]);

const circleProject = "/project/{vcs}/{organization}/{repo}";
const insights = "/insights/{vcs}/{organization}/{repo}";
const circlePage = { "page-token?": text("next_page_token from the previous response", 2048) };
const circleBranch = { "branch?": branch };
const windowFilter = { "reporting-window?": choice("last-24-hours", "last-7-days", "last-30-days", "last-60-days", "last-90-days") };

const circleci = service({
  id: "circleci", name: "CircleCI", category: engineering, base: "https://circleci.com/api/v2",
  url: "https://circleci.com/account/api", headers: { "Circle-Token": "{token}" }, verify: "/me",
  help: "Use a CircleCI Cloud personal API token. It inherits your project access: read pipelines and Insights, or allow cancellations and schedule edits only with project write rights.",
  description: "Follow pipelines through workflows and jobs, investigate flaky tests and trends, cancel work or edit schedule descriptions without running builds.",
}, [
  get("list_pipelines", "Find recent pipelines by VCS (gh or bb), organization, repo and optional branch.", `${circleProject}/pipeline`, { ...circlePage, ...circleBranch }),
  get("list_workflows", "Review a pipeline's workflows by pipeline ID.", "/pipeline/{pipelineId}/workflow", circlePage),
  get("list_organizations", "Find organizations and VCS providers available to this user.", "/me/collaborations"),
  get("get_project", "Find a project's ID, slug and VCS metadata.", circleProject),
  get("list_my_pipelines", "List pipelines you triggered in a project.", `${circleProject}/pipeline/mine`, circlePage),
  get("get_pipeline", "Inspect a pipeline's trigger, revision, state and errors.", "/pipeline/{pipelineId}"),
  get("get_pipeline_by_number", "Look up a project's pipeline ID by pipeline number.", `${circleProject}/pipeline/{pipelineNumber}`),
  get("get_workflow", "Check workflow state and timing by workflow ID.", "/workflow/{workflowId}"),
  get("list_jobs", "Trace jobs, dependencies and failed stages in a workflow.", "/workflow/{workflowId}/job"),
  get("get_job", "Inspect an individual job by UUID.", "/jobs/{jobId}"),
  get("list_insight_branches", "Find branches with Insights data, optionally for one workflow.", `${insights}/branches`, { "workflow-name?": id }),
  get("list_flaky_tests", "Identify flaky tests for this project.", `${insights}/flaky-tests`),
  get("get_workflow_metrics", "Compare workflow success rates, duration and credits by reporting window.", `${insights}/workflows`, {
    ...circlePage, ...circleBranch, ...windowFilter,
  }),
  get("list_workflow_runs", "Review recent executions of a named workflow within a time range.", `${insights}/workflows/{workflowName}`, {
    ...circlePage, ...circleBranch, "start-date?": timestamp, "end-date?": timestamp,
  }),
  get("get_job_metrics", "Locate slow or costly jobs in a named workflow.", `${insights}/workflows/{workflowName}/jobs`, {
    ...circlePage, ...circleBranch, ...windowFilter, "job-name?": text("Job name"),
  }),
  get("get_test_metrics", "Find frequently failing and slow tests in a workflow.", `${insights}/workflows/{workflowName}/test-metrics`, circleBranch),
  get("list_schedules", "Find a project's scheduled triggers and their IDs.", `${circleProject}/schedule`, circlePage),
  write("cancel_workflow", "Cancel a running workflow and its remaining jobs.", "POST", "/workflow/{workflowId}/cancel", {}, noBody),
  write("cancel_job", "Cancel a single job by UUID.", "POST", "/jobs/{jobId}/cancel", {}, noBody),
  write("update_schedule_details", "Edit a GitHub OAuth or Bitbucket schedule description or name without changing when it runs.", "PATCH", "/schedule/{scheduleId}", {
    description: text("New trigger description"), "name?": text("New trigger name", 100),
  }),
]);

const team = { "teamId?": id };
const vercelPage = { "limit?": limit, "since?": int(0), "until?": int(0) };
const vercelTeamPage = { ...team, ...vercelPage };
const projectDomains = "/v9/projects/{project}/domains";
const ciAttempts = "/v1/vercel-ci/invocations/{invocationId}/attempts";
const teamQuery = { query: ({ teamId }) => teamId ? { teamId } : {} };

const vercel = service({
  id: "vercel", name: "Vercel", category: cloud, base: "https://api.vercel.com",
  url: "https://vercel.com/account/tokens", verify: "/v2/user",
  help: "Scope an access token to the intended account or team. Read deployments, domains and checks; cancellations and annotations require the corresponding team write rights.",
  description: "Trace deployments through checks, aliases and domains, review Vercel CI attempts, cancel unfinished work and annotate rollbacks or DNS records.",
}, [
  get("list_deployments", "Check deployment states by project and target. Use Unix milliseconds for since and until.", "/v7/deployments?limit=15", {
    ...vercelTeamPage, "projectId?": id, "target?": choice("production", "preview"), "branch?": branch, "sha?": sha,
    "state?": choice("BUILDING", "ERROR", "INITIALIZING", "QUEUED", "READY", "CANCELED", "BLOCKED"),
  }),
  get("list_domains", "Find registered domains. Page with the next timestamp in until.", "/v5/domains?limit=20", vercelTeamPage),
  get("list_teams", "Find team IDs to scope Vercel queries and actions.", "/v2/teams", vercelPage),
  get("list_check_runs", "Inspect check results for a deployment.", "/v2/deployments/{deploymentId}/check-runs", team),
  get("get_check_run", "Review a deployment check run's conclusion and output.", "/v2/deployments/{deploymentId}/check-runs/{checkRunId}", team),
  get("list_deployment_aliases", "See the aliases assigned to a deployment.", "/v2/deployments/{deploymentId}/aliases", team),
  get("list_aliases", "Find the deployments behind project aliases.", "/v4/aliases", { ...vercelTeamPage, "domain?": id, "projectId?": id }),
  get("get_domain", "Inspect registration and nameserver details for a domain in your account.", "/v5/domains/{domain}", team),
  get("get_domain_config", "Check domain configuration for a Vercel project.", "/v6/domains/{domain}/config", { ...team, "projectIdOrName?": id }),
  get("list_dns_records", "List the DNS records managed by Vercel for a domain.", "/v5/domains/{domain}/records", vercelTeamPage),
  get("list_project_domains", "Review project domains, verification state and branch assignments.", projectDomains, {
    ...vercelTeamPage, "gitBranch?": branch, "verified?": bool, "target?": choice("production", "preview"),
  }),
  get("get_project_domain", "Inspect a project's domain mapping and verification status.", `${projectDomains}/{domain}`, team),
  get("list_ci_invocations", "Find CI invocations by branch or source control provider.", "/v2/vercel-ci/invocations", {
    ...team, "branchName?": branch, "provider?": choice("github", "gitlab", "bitbucket", "vercel"), "limit?": limit, "cursor?": cursor,
  }),
  get("list_ci_attempts", "Review attempts for one Vercel CI invocation.", ciAttempts, team),
  write("cancel_deployment", "Cancel a queued or building deployment, not a live deployment.", "PATCH", "/v12/deployments/{deploymentId}/cancel", team, noBody, teamQuery),
  write("cancel_ci_attempt", "Stop scheduling new work in a CI attempt, allowing running work to finish.", "POST", `${ciAttempts}/{attempt}/cancel`, team, noBody, teamQuery),
  write("update_rollback_description", "Record the reason for an existing rollback without starting one.", "PATCH", "/v1/projects/{projectId}/rollback/{deploymentId}/update-description", {
    description: text("Rollback reason", 1000),
  }),
  write("comment_dns_record", "Change only the comment on a DNS record, leaving traffic unchanged.", "PATCH", "/v1/domains/records/{recordId}", {
    ...team, comment: text("Record ownership or purpose"),
  }, ({ comment }) => ({ comment }), teamQuery),
]);

const site = "/sites/{siteId}";
const deploy = "/deploys/{deployId}";
const netlify = service({
  id: "netlify", name: "Netlify", category: cloud, base: "https://api.netlify.com/api/v1",
  url: "https://app.netlify.com/user/applications", verify: "/user",
  help: "Create a personal access token under Applications. Use a member with site and build read access; publishing controls require permission to manage deploys.",
  description: "Inspect site deploys, builds, published file metadata and branch traffic. Cancel a build in progress or lock and unlock deploy publishing.",
}, [
  get("list_sites", "Find sites and URLs by name or membership.", "/sites?per_page=10", {
    ...page, "name?": text("Site name"), "filter?": choice("all", "owner", "guest"),
  }),
  get("list_deploys", "Inspect deploys by site ID, branch, context or state.", `${site}/deploys?per_page=10`, {
    ...page, "branch?": branch, "deploy-previews?": bool, "production?": bool,
    "state?": choice("new", "pending_review", "accepted", "rejected", "enqueued", "building", "uploading", "uploaded", "preparing", "prepared", "processing", "processed", "ready", "error", "retrying"),
  }),
  get("get_deploy", "Review a deploy's revision, state, lock and publish time.", deploy),
  get("list_builds", "Find site builds, optionally for a commit SHA.", `${site}/builds`, { ...page, "sha?": sha }),
  get("get_build", "Check a build's progress, error and associated deploy ID.", "/builds/{buildId}"),
  get("list_accounts", "Find the IDs of teams you belong to.", "/accounts?minimal=true"),
  get("get_build_status", "Check active and queued builds against account concurrency.", "/{accountId}/builds/status"),
  get("list_deployed_branches", "Find branches with active deployments.", `${site}/deployed-branches`),
  get("list_traffic_splits", "Inspect current traffic allocations between site branches.", `${site}/traffic_splits`),
  get("list_site_files", "List published file names, digests and sizes, not file bodies.", `${site}/files`),
  get("list_deploy_files", "Compare a deploy's file metadata with the published site.", `${deploy}/files`),
  get("list_functions", "See deployed function names, regions and revisions.", `${site}/functions`),
  get("list_forms", "Inspect site form definitions and submission counts without responses.", `${site}/forms`),
  write("cancel_deploy", "Cancel a deploy that is still in progress.", "POST", `${deploy}/cancel`, {}, noBody),
  write("lock_deploy", "Lock the published deploy to pause automatic publishing.", "POST", `${deploy}/lock`, {}, noBody),
  write("unlock_deploy", "Unlock a deploy to resume automatic publishing.", "POST", `${deploy}/unlock`, {}, noBody),
]);

const zone = "/zones/{zoneId}";
const zonePage = { "page?": int(), "per_page?": int(5, 50) };
const record = `${zone}/dns_records/{recordId}`;
const dnsTag = { ...text("Record tag as name:value", 100), pattern: "^[A-Za-z0-9_-]+:[^\\r\\n]+$", examples: ["owner:operations"] };
const cloudflare = service({
  id: "cloudflare", name: "Cloudflare", category: cloud, base: "https://api.cloudflare.com/client/v4",
  url: "https://dash.cloudflare.com/profile/api-tokens", verify: "/user/tokens/verify",
  help: "Use a user API token for selected zones with Zone Read and DNS Read. Add Zone Settings or SSL and Certificates Read for diagnostics, DNS Edit for notes and tags, Cache Purge for eviction.",
  description: "Check zone, DNS and certificate status. Document records without changing routing, or purge cached content for one cache tag.",
}, [
  get("list_zones", "Find zones by domain, account ID or status.", "/zones?per_page=20", {
    ...zonePage, "name?": id, "account.id?": id, "status?": choice("active", "pending", "initializing", "moved"),
  }),
  get("list_records", "Inspect DNS records in a zone by name, type or proxy state.", `${zone}/dns_records?per_page=25`, {
    ...page, "name?": text("Fully qualified record name", 253), "type?": choice("A", "AAAA", "CAA", "CNAME", "HTTPS", "MX", "NS", "PTR", "SRV", "TXT"), "proxied?": bool,
  }),
  get("get_zone", "Check activation state, plan and assigned nameservers.", zone),
  get("get_record", "Review a record including its comment and tags before editing.", record),
  get("get_record_usage", "Check DNS record usage against the zone's quota.", `${zone}/dns_records/usage`),
  get("get_dns_settings", "Review zone-wide DNS settings and nameserver configuration.", `${zone}/dns_settings`),
  get("get_dnssec", "Check the zone's DNSSEC status and delegation information.", `${zone}/dnssec`),
  get("get_zone_setting", "Check one HTTPS, TLS or caching setting.", `${zone}/settings/{setting}`, {
    setting: choice("always_use_https", "ssl", "min_tls_version", "tls_1_3", "browser_cache_ttl", "cache_level"),
  }),
  get("get_universal_ssl", "Check whether Universal SSL is enabled.", `${zone}/ssl/universal/settings`),
  get("list_certificate_packs", "Inspect edge certificate coverage and expiration dates.", `${zone}/ssl/certificate_packs`, zonePage),
  write("comment_record", "Update a DNS record's comment without changing DNS answers.", "PATCH", record, { comment: text("Record purpose or ownership", 100) }),
  write("set_record_tags", "Replace one DNS record's metadata tags, not its DNS value.", "PATCH", record, { tags: list(dnsTag, 10) }),
  write("purge_cache_tag", "Invalidate only the cached objects carrying one exact cache tag.", "POST", `${zone}/purge_cache`, {
    tag: { ...text("Single cache tag without wildcards", 128), pattern: "^[A-Za-z0-9_][A-Za-z0-9:_.-]*$" },
  }, ({ tag }) => ({ tags: [tag] })),
]);

const project = "/projects/{projectId}";
const droplet = "/droplets/{dropletId}";
const projectName = text("Unique project name", 175);
const projectDetails = { "description?": text("Project description", 255), "environment?": choice("Development", "Staging", "Production") };
const digitalocean = service({
  id: "digitalocean", name: "DigitalOcean", category: cloud, base: "https://api.digitalocean.com/v2",
  url: "https://cloud.digitalocean.com/account/api/tokens", verify: "/projects?per_page=1",
  help: "Choose project:read, droplet:read and read scopes for needed inventory. Add project:create, project:update or tag:create only for those changes.",
  description: "Map projects to Droplets, volumes, snapshots and regions. Create projects and tags or update project metadata without altering running resources.",
}, [
  get("list_projects", "List cloud projects and deployment environments.", "/projects?per_page=25", page),
  get("list_droplets", "Check Droplet sizes and running status, optionally by tag.", "/droplets?per_page=15", { ...page, "tag_name?": id }),
  get("get_project", "Read a project's purpose, owner and environment.", project),
  get("get_default_project", "Identify the default destination for new resources.", "/projects/default"),
  get("list_project_resources", "Map a project to its resource URNs and statuses.", `${project}/resources`, page),
  get("get_droplet", "Inspect one Droplet's region, size, status and image.", droplet),
  get("list_droplet_actions", "Check provisioning and maintenance history for one Droplet.", `${droplet}/actions`, page),
  get("list_droplet_backups", "Review available backups and creation dates.", `${droplet}/backups`, page),
  get("list_droplet_snapshots", "Find snapshots of a specific Droplet.", `${droplet}/snapshots`, page),
  get("list_snapshots", "Browse snapshot inventory by resource type.", "/snapshots", { ...page, "resource_type?": choice("droplet", "volume") }),
  get("list_volumes", "Find block storage and attached Droplets by region or volume name.", "/volumes", { ...page, "region?": id, "name?": id }),
  get("list_regions", "Review regions, features and current availability.", "/regions", page),
  get("list_sizes", "Compare available Droplet sizes, regions and pricing.", "/sizes", page),
  get("list_tags", "Check existing tags and resource counts.", "/tags", page),
  get("get_tag", "Inspect counts for a single tag.", "/tags/{tagName}"),
  write("create_project", "Create an empty project for organizing infrastructure.", "POST", "/projects", {
    name: projectName, purpose: text("Project purpose, such as Service or API", 255), ...projectDetails,
  }),
  write("update_project", "Revise a project's purpose, description or environment label without moving resources.", "PATCH", project, {
    ...projectDetails, purpose: text("Project purpose", 255), "name?": projectName,
  }),
  write("create_tag", "Create an inventory tag without attaching it to any resources.", "POST", "/tags", {
    name: { ...text("Tag name", 255), pattern: "^[A-Za-z0-9_:-]+$" },
  }),
]);

const pdPage = { "limit?": limit, "offset?": int(0, 10000) };
const pdSearch = { ...pdPage, "query?": text("Name to search for", 200) };
const pdIncident = "/incidents/{incidentId}";
const pdNote = text("Incident note", 2000);
const pagerduty = service({
  id: "pagerduty", name: "PagerDuty", category: cloud, base: "https://api.pagerduty.com",
  url: "https://support.pagerduty.com/main/docs/api-access-keys", verify: "/users/me",
  headers: { Authorization: "Token token={token}", Accept: "application/vnd.pagerduty+json;version=2" },
  help: "Use a US personal user API key, not a general account key. Your role needs read access to incidents, services and schedules, and incident responder rights for changes.",
  description: "Find open incidents, review response history and on-call coverage, add notes and acknowledge or resolve an incident.",
}, [
  get("list_incidents", "Track triggered and acknowledged incidents by team, service, urgency or date range.", "/incidents?statuses[]=triggered&statuses[]=acknowledged&limit=20", {
    ...pdPage, ...sinceUntil, "service_ids[]?": id, "team_ids[]?": id, "urgencies[]?": choice("high", "low"),
  }),
  get("list_oncalls", "Check who is on call for a schedule, escalation policy or window.", "/oncalls?limit=20", {
    ...pdPage, ...sinceUntil, "schedule_ids[]?": id, "escalation_policy_ids[]?": id, "user_ids[]?": id, "earliest?": bool,
  }),
  get("get_incident", "Review incident status, assignments and priority by ID.", pdIncident),
  get("list_incident_notes", "Read the responder notes on an incident.", `${pdIncident}/notes`),
  get("list_incident_changes", "Review the incident timeline without requesting alert payloads.", `${pdIncident}/log_entries?is_overview=true`, { ...pdPage, ...sinceUntil }),
  get("list_services", "Find monitored services by name and team.", "/services", { ...pdSearch, "team_ids[]?": id }),
  get("list_teams", "Find team IDs for incident and schedule filters.", "/teams", pdSearch),
  get("list_priorities", "Review the account's incident priority definitions.", "/priorities", pdPage),
  get("list_escalation_policies", "Find escalation paths by name or team.", "/escalation_policies", { ...pdSearch, "team_ids[]?": id }),
  get("list_schedules", "Search schedules by name or team.", "/schedules", { ...pdSearch, "team_ids[]?": id }),
  get("get_schedule", "Inspect schedule layers and overrides within a time window.", "/schedules/{scheduleId}", sinceUntil),
  get("list_maintenance_windows", "Check current or planned service maintenance.", "/maintenance_windows", {
    ...pdSearch, "filter?": choice("past", "future", "ongoing", "open", "all"),
  }),
  write("add_incident_note", "Add an internal responder note to one incident.", "POST", `${pdIncident}/notes`, {
    content: pdNote,
  }, ({ content }) => ({ note: { content } })),
  write("acknowledge_incident", "Acknowledge a triggered incident as the key owner. Check status first: this can reopen a resolved incident.", "PUT", pdIncident, {},
    () => ({ incident: { type: "incident_reference", status: "acknowledged" } })),
  write("resolve_incident", "Resolve one incident with a summary of the fix.", "PUT", pdIncident, { resolution: pdNote },
    ({ resolution }) => ({ incident: { type: "incident_reference", status: "resolved", resolution } })),
  write("retitle_incident", "Clarify an incident title without changing its status or routing.", "PUT", pdIncident, { title },
    ({ title }) => ({ incident: { type: "incident_reference", title } })),
]);

const bbRepo = "/repositories/{workspace}/{repo}";
const bbPull = `${bbRepo}/pullrequests/{pullId}`;
const bbPage = { "page?": int(), "pagelen?": int(10, 100) };
const bbFilter = { ...bbPage, "q?": text("Bitbucket filter expression"), "sort?": text("Field name, prefixed with - for descending", 100) };
const bitbucket = service({
  id: "bitbucket", name: "Bitbucket Cloud", category: engineering, base: "https://api.bitbucket.org/2.0",
  url: "https://support.atlassian.com/bitbucket-cloud/docs/use-oauth-on-bitbucket-cloud/", verify: "/user",
  help: "Use a Bitbucket OAuth 2 bearer token with account, repository, project and pullrequest read scopes. Add pullrequest:write for PR changes. Renew expired tokens; do not use an app password.",
  description: "Explore workspaces, repositories and commit statuses, open pull requests, review changes and track review tasks through resolution.",
}, [
  get("list_workspaces", "Find workspaces available to the current user.", "/user/workspaces", bbPage),
  get("list_projects", "List a workspace's projects and keys.", "/workspaces/{workspace}/projects", bbPage),
  get("list_repositories", "Filter a workspace's repositories by project or name.", "/repositories/{workspace}", bbFilter),
  get("get_repository", "Read a repository's description, project and main branch.", bbRepo),
  get("list_branches", "Find branches and tip commits.", `${bbRepo}/refs/branches`, bbFilter),
  get("list_tags", "Browse release tags and target commits.", `${bbRepo}/refs/tags`, bbFilter),
  get("list_commits", "Review commit history for the repository.", `${bbRepo}/commits`, bbPage),
  get("get_commit", "Inspect one commit and its parents by hash.", `${bbRepo}/commit/{commit}`),
  get("list_commit_statuses", "Check build results reported on a commit.", `${bbRepo}/commit/{commit}/statuses`, bbFilter),
  get("list_pulls", "Find open, merged or declined pull requests.", `${bbRepo}/pullrequests`, {
    ...bbPage, "state?": choice("OPEN", "MERGED", "DECLINED", "SUPERSEDED"),
  }),
  get("get_pull", "Check a pull request's source, destination, description and reviewers.", bbPull),
  get("list_pull_commits", "Review the commits in a pull request.", `${bbPull}/commits`, bbPage),
  get("list_pull_statuses", "Inspect checks on the PR's latest commit.", `${bbPull}/statuses`, bbFilter),
  get("list_pull_activity", "Review the history of approvals, edits and comments.", `${bbPull}/activity`, bbPage),
  get("list_pull_comments", "Read the PR discussion and inline feedback.", `${bbPull}/comments`, bbPage),
  get("list_pull_tasks", "Find outstanding review tasks, for example with q set to state = \"UNRESOLVED\".", `${bbPull}/tasks`, bbFilter),
  write("create_pull", "Open a PR between two existing branches of this repository.", "POST", `${bbRepo}/pullrequests`, {
    title, source: branch, destination: branch, "description?": markdown,
  }, ({ title, source, destination, description }) => ({
    title, description, source: { branch: { name: source } }, destination: { branch: { name: destination } },
  })),
  write("comment_pull", "Add a PR comment or reply to an existing comment.", "POST", `${bbPull}/comments`, {
    message: markdown, "parentId?": int(),
  }, ({ message, parentId }) => ({ content: { raw: message }, ...(parentId && { parent: { id: parentId } }) })),
  write("create_pull_task", "Create an actionable PR review task, optionally attached to a comment.", "POST", `${bbPull}/tasks`, {
    message: text("Review task", 1000), "commentId?": int(),
  }, ({ message, commentId }) => ({ content: { raw: message }, ...(commentId && { comment: { id: commentId } }) })),
  write("set_pull_task_state", "Resolve or reopen a single PR task.", "PUT", `${bbPull}/tasks/{taskId}`, { state: choice("RESOLVED", "UNRESOLVED") }),
  write("request_changes", "Register a request for changes on an open PR as the current reviewer.", "POST", `${bbPull}/request-changes`, {}, noBody),
]);

const sentryOrg = "/organizations/{organization}";
const sentryIssue = `${sentryOrg}/issues/{issueId}`;
const sentryRelease = `${sentryOrg}/releases/{version}`;
const sentryCursor = { "cursor?": cursor };
const sentryPage = { ...sentryCursor, "per_page?": limit, "query?": text("Search expression") };
const sentryFilters = { "project?": int(), "environment?": text("Environment name"), "statsPeriod?": choice("1h", "24h", "7d", "14d", "30d") };
const sentry = service({
  id: "sentry", name: "Sentry", category: engineering, base: "https://sentry.io/api/0",
  url: "https://sentry.io/settings/account/api/auth-tokens/", verify: "/organizations/?per_page=1",
  help: "Use a user auth token with org:read, project:read and event:read for your organizations. Add event:write for issue triage and comments.",
  description: "Triage issues by project, release and environment, trace activity and deployments, comment, assign owners and update issue status without fetching event payloads.",
}, [
  get("list_organizations", "Find organization slugs for the authenticated account.", "/organizations/", sentryPage),
  get("list_projects", "Search an organization's projects and find numeric IDs.", `${sentryOrg}/projects/`, sentryPage),
  get("list_teams", "Look up teams for issue ownership.", `${sentryOrg}/teams/`, sentryPage),
  get("list_environments", "Find environment names for issue and release filters.", `${sentryOrg}/environments/`),
  get("list_issues", "Search issue summaries, for example is:unresolved, and rank by recency, frequency or users.", `${sentryOrg}/issues/`, {
    ...sentryCursor, ...sentryFilters, "query?": text("Sentry issue search"), "limit?": limit, "sort?": choice("date", "freq", "new", "recommended", "trends", "user"),
  }),
  get("get_issue", "Review an issue by numeric ID, including status, assignee and counts.", `${sentryIssue}/`, { "environment?": text("Environment name") }),
  get("list_issue_activity", "Review assignment changes, resolutions and regressions.", `${sentryIssue}/activities/`),
  get("list_issue_comments", "Read responder comments, newest first.", `${sentryIssue}/notes/`, sentryCursor),
  get("list_releases", "Find releases by project, version search or environment.", `${sentryOrg}/releases/`, { ...sentryPage, ...sentryFilters }),
  get("get_release", "Inspect release metadata and associated projects by version.", `${sentryRelease}/`),
  get("list_release_commits", "Trace the changes associated with a release.", `${sentryRelease}/commits/`, sentryCursor),
  get("list_release_deploys", "See when a release reached each environment.", `${sentryRelease}/deploys/`, sentryCursor),
  write("comment_issue", "Add a Markdown comment to one Sentry issue.", "POST", `${sentryIssue}/notes/`, { text: markdown }),
  write("assign_issue", "Assign an issue to a project user or team by numeric ID.", "PUT", `${sentryIssue}/`, {
    ownerType: choice("user", "team"), ownerId: int(),
  }, ({ ownerType, ownerId }) => ({ assignedTo: `${ownerType}:${ownerId}` })),
  write("set_issue_status", "Resolve, reopen or mark an issue for resolution in the next release.", "PUT", `${sentryIssue}/`, {
    status: choice("resolved", "unresolved", "resolvedInNextRelease"),
  }),
  write("bookmark_issue", "Set or remove your personal bookmark on an issue.", "PUT", `${sentryIssue}/`, { isBookmarked: bool }),
]);

const renderService = "/services/{serviceId}";
const renderDeploy = `${renderService}/deploys/{deployId}`;
const renderPage = { "cursor?": cursor, "limit?": limit };
const renderSearch = { ...renderPage, "name?": text("Name to match"), "ownerId?": id };
const renderDates = { "createdAfter?": timestamp, "createdBefore?": timestamp };
const renderName = text("Name", 100);
const render = service({
  id: "render", name: "Render", category: cloud, base: "https://api.render.com/v1",
  url: "https://dashboard.render.com/u/settings#api-keys", verify: "/owners?limit=1",
  help: "Use a Render account API key. Workspace roles determine read access to projects, services and deploys. Changes require permission to manage the project or cancel its deploys.",
  description: "Follow a workspace through projects, environments, services, deploys and events. Organize projects and environments or cancel a pending deploy.",
}, [
  get("list_owners", "Find workspaces and owner IDs. Pass the last item's cursor to continue.", "/owners", { ...renderPage, "name?": renderName }),
  get("list_projects", "Find projects by owner, name or creation period.", "/projects", { ...renderSearch, ...renderDates }),
  get("get_project", "Find the owner and environment IDs for a project.", project),
  get("list_environments", "Review project environments and resource IDs.", "/environments", { ...renderSearch, "projectId?": id }),
  get("get_environment", "Find the services and databases grouped in an environment.", "/environments/{environmentId}"),
  get("list_services", "Find services by environment, owner, region or suspension state.", "/services", {
    ...renderSearch, "environmentId?": id, "region?": id, "includePreviews?": bool, "suspended?": choice("suspended", "not_suspended"),
  }),
  get("get_service", "Check a service's deployment mode, source branch, region and status.", renderService),
  get("list_deploys", "Trace service deploys by creation window or deployment phase.", `${renderService}/deploys`, {
    ...renderPage, ...renderDates, "status?": choice("created", "queued", "build_in_progress", "pre_deploy_in_progress", "update_in_progress", "live", "deactivated", "build_failed", "pre_deploy_failed", "update_failed", "canceled"),
  }),
  get("get_deploy", "Inspect the deploy's commit, trigger, timing and state.", renderDeploy),
  get("list_events", "Find recent service events within a time range.", `${renderService}/events`, { ...renderPage, "startTime?": timestamp, "endTime?": timestamp }),
  get("get_event", "Review a service event by ID.", "/events/{eventId}"),
  get("list_custom_domains", "Check service domains and verification status.", `${renderService}/custom-domains`, {
    ...renderPage, "verificationStatus?": choice("verified", "unverified"), "domainType?": choice("apex", "subdomain"),
  }),
  get("list_instances", "Check running instances for a Render service.", `${renderService}/instances`),
  write("create_project", "Create a project with named empty environments, not services.", "POST", "/projects", {
    ownerId: id, name: renderName, environments: list(object({ name: renderName }), 5),
  }),
  write("rename_project", "Rename one project without moving resources.", "PATCH", project, { name: renderName }),
  write("create_environment", "Add an empty environment to an existing project.", "POST", "/environments", { projectId: id, name: renderName }),
  write("rename_environment", "Rename an environment without changing protection settings.", "PATCH", "/environments/{environmentId}", { name: renderName }),
  write("cancel_deploy", "Cancel a service deploy that has not finished.", "POST", `${renderDeploy}/cancel`, {}, noBody),
]);

const flyApp = "/apps/{appName}";
const volume = `${flyApp}/volumes/{volumeId}`;
const flyCluster = "/postgres/{clusterId}";
const flyPage = { "limit?": limit, "cursor?": cursor };
const flyio = service({
  id: "flyio", name: "Fly.io", category: cloud, base: "https://api.machines.dev/v1",
  url: "https://fly.io/docs/security/tokens/", verify: "/tokens/current",
  help: "Use a read-only organization token for inventory. For changes, use a short-lived app deploy token where possible, or an organization token for app creation and managed database backups.",
  description: "Inspect app, Machine, certificate and storage inventory. Reserve an empty app, take snapshots or back up managed Postgres without host access.",
}, [
  get("list_apps", "List applications in an organization by slug.", "/apps", { org_slug: id, ...flyPage }),
  get("get_app", "Check an app's name, organization and status.", flyApp),
  // Summary mode omits the Machine config, including environment values and commands.
  get("list_machines", "Review Machine states by region without reading configuration.", `${flyApp}/machines?summary=true`, {
    ...flyPage, "region?": id, "state?": choice("created", "starting", "started", "stopping", "stopped", "suspended", "replacing", "destroying"),
  }),
  get("list_region_capacity", "Inspect platform regions and available capacity.", "/platform/regions"),
  get("list_certificates", "Check certificate coverage and provisioning status by hostname filter.", `${flyApp}/certificates`, { ...flyPage, "filter?": text("Hostname filter", 253) }),
  get("get_certificate", "Inspect certificate status and outstanding DNS validation requirements.", `${flyApp}/certificates/{hostname}`),
  get("list_volumes", "List app volumes, their sizes and attached Machine IDs.", `${flyApp}/volumes`, flyPage),
  get("list_org_volumes", "Review volumes across an organization, optionally in one region.", "/orgs/{organization}/volumes", { ...flyPage, "region?": id }),
  get("get_volume", "Inspect volume usage and backup settings.", volume),
  get("list_snapshots", "Review available volume snapshots before taking a new one.", `${volume}/snapshots`),
  get("list_postgres_clusters", "Find managed Postgres cluster IDs in an organization.", "/postgres", { org_slug: id }),
  get("get_postgres_cluster", "Review the managed cluster's region, status and storage use.", flyCluster),
  get("list_postgres_backups", "Check managed database backup history and completion state.", `${flyCluster}/backups`),
  write("create_app", "Reserve an empty app without deploying code, allocating an IP or provisioning Machines.", "POST", "/apps", {
    org_slug: id, name: { ...text("Globally unique app name", 63), pattern: "^[a-z0-9]+(?:-[a-z0-9]+)*$", examples: ["example-staging"] },
  }),
  write("create_snapshot", "Take a volume snapshot. Snapshot storage may incur charges.", "POST", `${volume}/snapshots`, {}, noBody),
  write("enable_daily_snapshots", "Enable daily backups for one volume without shortening retention. Storage charges may apply.", "PUT", volume, {},
    () => ({ auto_backup_enabled: true })),
  write("create_postgres_backup", "Start a managed Postgres backup. Check existing backups first; storage charges may apply.", "POST", `${flyCluster}/backups`, {
    type: choice("full", "incr", "diff"),
  }),
]);

// Keep documents fixed and select just the metadata we need. The REST build
// and job objects can include environment variables and command lines.
const graphBody = query => variables => ({ query, variables });
const bkRead = (name, description, fields, query) => readPost(name, description, "/v1", fields, graphBody(query));
const bkWrite = (name, description, fields, mutation) => write(name, description, "POST", "/v1", fields, graphBody(mutation));
const bkPage = { "first?": int(1, 50), "after?": cursor };
const bkOrg = { slug: { ...id, description: "Organization slug" } };
const bkPipeline = { slug: { ...text("Organization/pipeline slug"), pattern: "^[\\w.-]+/[\\w.-]+$", examples: ["my-org/my-pipeline"] } };
const bkBuild = { slug: { ...text("Organization/pipeline/build-number"), pattern: "^[\\w.-]+/[\\w.-]+/\\d+$", examples: ["my-org/my-pipeline/123"] } };
const bkBuildId = text("GraphQL build id, not its number or uuid", 256);
const pageInfo = "pageInfo { hasNextPage endCursor }";
const pipelineFields = "id slug name description url defaultBranch favorite tags { label }";
const buildFields = "id uuid number state branch commit message url createdAt startedAt finishedAt";
const jobFields = `__typename
  ... on JobTypeCommand { id uuid label state url exitStatus startedAt finishedAt }
  ... on JobTypeBlock { id uuid label state }
  ... on JobTypeWait { id uuid label state }
  ... on JobTypeTrigger { id uuid label state triggered { number state url } }`;

const buildkite = service({
  id: "buildkite", name: "Buildkite", category: engineering, base: "https://graphql.buildkite.com",
  url: "https://buildkite.com/user/api-access-tokens", verify: { path: "/v1", body: { query: "query Verify { viewer { user { id } } }" } },
  help: "Enable GraphQL API access on a token for the intended organizations. It inherits user rights, not REST scopes. Use pipeline read access for inspection and build write rights for annotations and cancellation.",
  description: "Trace Buildkite pipelines, builds, jobs and annotations. Favorite pipelines, append build notes or cancel work without running commands or retrieving logs.",
}, [
  bkRead("list_organizations", "Find organization names and slugs for your account.", { "first?": limit },
    `query Organizations($first: Int = 25) { viewer { organizations(first: $first) { edges { node { id slug name } } } } }`),
  bkRead("list_teams", "Find organization teams by name.", { ...bkOrg, ...bkPage, "search?": text("Team name") },
    `query Teams($slug: ID!, $first: Int = 20, $after: String, $search: String) {
      organization(slug: $slug) { teams(first: $first, after: $after, search: $search) {
        ${pageInfo} edges { node { id name slug description } }
      } }
    }`),
  bkRead("list_pipelines", "Search pipelines, optionally filtering by favorites or archived state.", {
    ...bkOrg, ...bkPage, "search?": text("Pipeline name"), "favorite?": bool, "archived?": bool,
  }, `query Pipelines($slug: ID!, $first: Int = 20, $after: String, $search: String, $favorite: Boolean, $archived: Boolean) {
    organization(slug: $slug) { pipelines(first: $first, after: $after, search: $search, favorite: $favorite, archived: $archived) {
      ${pageInfo} edges { node { ${pipelineFields} } }
    } }
  }`),
  bkRead("get_pipeline", "Find the pipeline's GraphQL ID, default branch, tags and favorite state.", bkPipeline,
    `query Pipeline($slug: ID!) { pipeline(slug: $slug) { ${pipelineFields} } }`),
  bkRead("list_builds", "Find builds by branch, commit or state. Pass endCursor as after for the next page.", {
    ...bkPipeline, ...bkPage, "branch?": list(branch, 5), "commit?": list(sha, 5),
    "state?": list(choice("SCHEDULED", "RUNNING", "PASSED", "FAILED", "FAILING", "CANCELING", "CANCELED", "BLOCKED", "SKIPPED"), 9),
  }, `query Builds($slug: ID!, $first: Int = 20, $after: String, $branch: [String!], $commit: [String!], $state: [BuildStates!]) {
    pipeline(slug: $slug) { builds(first: $first, after: $after, branch: $branch, commit: $commit, state: $state) {
      ${pageInfo} edges { node { ${buildFields} } }
    } }
  }`),
  bkRead("get_build", "Check a numbered build's state, commit, timing and GraphQL ID.", bkBuild,
    `query Build($slug: ID!) { build(slug: $slug) { ${buildFields} } }`),
  bkRead("list_jobs", "Review jobs, blocked steps, exit status and downstream builds.", { ...bkBuild, ...bkPage },
    `query Jobs($slug: ID!, $first: Int = 20, $after: String) {
      build(slug: $slug) { jobs(first: $first, after: $after) { ${pageInfo} edges { node { ${jobFields} } } } }
    }`),
  bkRead("get_job", "Check the status of one job using its uuid.", { uuid: id },
    `query Job($uuid: ID!) { job(uuid: $uuid) { ${jobFields} } }`),
  bkRead("list_annotations", "Read build notes and test summaries as text.", { ...bkBuild, ...bkPage },
    `query Annotations($slug: ID!, $first: Int = 20, $after: String) {
      build(slug: $slug) { annotations(first: $first, after: $after) {
        ${pageInfo} edges { node { id context style body { text } updatedAt } }
      } }
    }`),
  bkWrite("set_pipeline_favorite", "Add or remove a pipeline from your favorites.", { id: text("GraphQL pipeline id", 256), favorite: bool },
    `mutation Favorite($id: ID!, $favorite: Boolean!) { pipelineFavorite(input: {id: $id, favorite: $favorite}) { pipeline { id favorite } } }`),
  bkWrite("annotate_build", "Append a note to the FlatClaw build annotation without overwriting other annotations.", {
    buildId: bkBuildId, body: text("Build note in Markdown", 5000),
  }, `mutation Annotate($buildId: ID!, $body: String!) {
    buildAnnotate(input: {buildID: $buildId, body: $body, style: INFO, context: "flatclaw-notes", append: true}) { annotation { id } }
  }`),
  bkWrite("cancel_build", "Cancel an unfinished build by its GraphQL ID.", { id: bkBuildId },
    `mutation CancelBuild($id: ID!) { buildCancel(input: {id: $id}) { build { id state } } }`),
  bkWrite("cancel_job", "Cancel a single running command job, not the whole build.", { id: text("GraphQL id of a JobTypeCommand, not its uuid", 256) },
    `mutation CancelJob($id: ID!) { jobTypeCommandCancel(input: {id: $id}) { jobTypeCommand { id state } } }`),
]);

const uptimePage = { "page?": int(), "per_page?": int(1, 50) };
const day = { ...text("Calendar date YYYY-MM-DD", 10), pattern: "^\\d{4}-\\d{2}-\\d{2}$", examples: ["2026-01-01"] };
const uptimeDates = { "from?": day, "to?": day };
const statusPage = "/status-pages/{statusPageId}";
const uptimeIncident = "/v8/incidents/{incidentId}";
const groupName = text("Monitor group name", 120);
const betterstack = service({
  id: "betterstack", name: "Better Stack (Uptime)", category: cloud, base: "https://uptime.betterstack.com/api",
  url: "https://betterstack.com/settings/api-tokens/0", verify: "/v3/monitor-groups?per_page=1",
  help: "Create an Incidents API token for one team, not a global token. It covers uptime and incident reads as well as team changes; use approval for notes, incident transitions and group edits.",
  description: "Check availability, regional response times, on-call coverage and status reports. Coordinate incident response and organize monitor groups without editing checks.",
}, [
  // Full monitor and heartbeat resources can include request headers or ping
  // credentials. Status-page resources and incidents expose IDs for the metric reads.
  get("list_monitor_groups", "Review monitor groups and their paused state.", "/v3/monitor-groups", uptimePage),
  get("get_monitor_availability", "Review uptime, downtime and SLA for an existing monitor by date range.", "/v6/monitors/{monitorId}/sla", uptimeDates),
  get("get_response_times", "Compare the last 24 hours of response times across check regions.", "/v6/monitors/{monitorId}/response-times"),
  get("get_heartbeat_availability", "Check heartbeat availability by ID and date range without the ping URL.", "/v5/heartbeats/{heartbeatId}/availability", uptimeDates),
  get("list_oncall_schedules", "Review on-call coverage and shifts in a time window.", "/v7/on-call-schedules", {
    ...uptimePage, "from?": timestamp, "to?": timestamp,
  }),
  get("list_incident_groups", "Review grouped incidents and acknowledgment times.", "/v6/incident-groups", uptimePage),
  get("list_incidents", "Find incidents by date, state, monitor, heartbeat or incident group.", "/v8/incidents", {
    ...uptimePage, ...uptimeDates, "resolved?": bool, "acknowledged?": bool, "monitor_id?": id, "heartbeat_id?": id, "incident_group_id?": id,
  }),
  get("get_incident", "Check current incident status, duration and affected monitor or heartbeat.", uptimeIncident),
  get("list_status_pages", "Find status pages and their current aggregate state.", "/v8/status-pages", uptimePage),
  get("list_status_resources", "Find resource IDs and current availability for the components on a status page.", `/v6${statusPage}/resources`, uptimePage),
  get("list_status_reports", "Find published outage or maintenance reports by status page and resource.", `/v4${statusPage}/status-reports`, { ...uptimePage, "resource_id?": id }),
  get("list_status_updates", "Review public updates for a status report.", `/v4${statusPage}/status-reports/{reportId}/status-updates`, uptimePage),
  write("comment_incident", "Post a responder comment to an incident.", "POST", `${uptimeIncident}/comments`, { content: markdown }),
  write("acknowledge_incident", "Acknowledge an ongoing incident for the responding team.", "POST", `${uptimeIncident}/acknowledge`, {}, noBody),
  write("resolve_incident", "Mark an ongoing incident resolved after confirming recovery.", "POST", `${uptimeIncident}/resolve`, {}, noBody),
  write("create_monitor_group", "Create a group for organizing existing monitors.", "POST", "/v3/monitor-groups", { name: groupName, "sort_index?": int(0) }),
  write("rename_monitor_group", "Rename a monitor group without pausing checks.", "PATCH", "/v3/monitor-groups/{groupId}", { name: groupName }),
]);

export default [
  github, circleci, vercel, netlify, cloudflare, digitalocean, pagerduty,
  bitbucket, sentry, render, flyio, buildkite, betterstack,
];
