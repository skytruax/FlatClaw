// One isolated stdio server per account and service. This module is also read
// by Portal codegen, before npm dependencies for the servers are installed.
const bearer = { Authorization: "Bearer {token}" };
const raw = { Authorization: "{token}" };
const projects = "Project management";
const office = "Productivity";
const design = "Design";
const sales = "Sales & support";
const engineering = "Engineering";
const cloud = "Cloud & operations";
const marketing = "Marketing";

// Path slots accept opaque identifiers only. Queries are encoded separately;
// neither a URL, an HTTP method nor a GraphQL document is ever a tool input.
const read = (name, description, path, query, body) => ({ name, description, path, query, body });
const graph = (name, description, query) => read(name, description, "", null, { query });
function service(id, name, category, base, url, help, verify, operations, headers = bearer) {
  const probe = typeof verify === "string" ? { url: base + verify, headers } : { url: base + verify.path, headers, body: verify.body };
  return { id, name, category, base, url, help, probe, operations, headers,
    description: operations.map(o => o.description).join(" "), tools: operations.map(o => o.name) };
}

export const catalog = [
  service("lucidchart", "Lucidchart", design, "https://api.lucid.co/v1", "https://developer.lucid.co/reference/searchdocuments",
    "Use a Lucid API key with DocumentReadonly, or a user token with lucidchart.document.content:readonly.",
    { path: "/documents/search?pageSize=1", body: { product: ["lucidchart"], excludeTrashed: true } }, [
      read("search_documents", "Search diagram titles and contents.", "/documents/search?pageSize=20", "keywords", { product: ["lucidchart"], excludeTrashed: true }),
      read("get_document", "Inspect document metadata by ID.", "/documents/{documentId}"),
      read("get_contents", "Read pages and shapes in a diagram.", "/documents/{documentId}/contents"),
    ], { ...bearer, "Lucid-Api-Version": "1" }),
  service("miro", "Miro", design, "https://api.miro.com/v2", "https://developers.miro.com/docs/getting-started",
    "Use a Miro access token for your team with boards:read.", "/boards?limit=1", [
      read("search_boards", "Find whiteboards by title.", "/boards?limit=20", "query"),
      read("list_items", "Read items on a board.", "/boards/{boardId}/items?limit=50"),
    ]),
  service("microsoft365", "Microsoft 365", office, "https://graph.microsoft.com/v1.0", "https://learn.microsoft.com/graph/auth-v2-user",
    "Use a delegated Microsoft Graph access token with User.Read and the Mail.Read, Calendars.Read or Files.Read scopes you need. Renew it when it expires.", "/me", [
      read("list_messages", "Read recent Outlook message previews.", "/me/messages?$top=20&$select=id,subject,from,receivedDateTime,bodyPreview"),
      read("list_events", "Review calendar events.", "/me/events?$top=20&$select=subject,start,end,location"),
      read("list_files", "List OneDrive files.", "/me/drive/root/children?$top=30&$select=id,name,webUrl,lastModifiedDateTime"),
    ]),
  service("airtable", "Airtable", office, "https://api.airtable.com/v0", "https://airtable.com/create/tokens",
    "Create a personal token with schema.bases:read and data.records:read on selected bases.", "/meta/whoami", [
      read("list_bases", "Find accessible bases.", "/meta/bases"),
      read("list_tables", "Inspect table schemas.", "/meta/bases/{baseId}/tables"),
      read("list_records", "Read records by base and table ID.", "/{baseId}/{tableId}?maxRecords=25"),
    ]),
  service("box", "Box", office, "https://api.box.com/2.0", "https://developer.box.com/guides/authentication/",
    "Use a Box user access token with read access to files and folders.", "/users/me?fields=id", [
      read("search_files", "Search files and folders.", "/search?limit=20", "query"),
      read("list_items", "Browse a folder by ID (0 for root).", "/folders/{folderId}/items?limit=25"),
    ]),
  service("calendly", "Calendly", "Meetings", "https://api.calendly.com", "https://calendly.com/integrations/api_webhooks",
    "Create a personal access token in Integrations > API and webhooks.", "/users/me", [
      read("get_profile", "Get your user ID from your profile URI.", "/users/me"),
      read("list_events", "Review scheduled meetings for a user UUID.", "/scheduled_events?count=20&user=https://api.calendly.com/users/{userId}"),
      read("list_invitees", "Find event invitees.", "/scheduled_events/{eventId}/invitees?count=20"),
    ]),
  service("zoom", "Zoom", "Meetings", "https://api.zoom.us/v2", "https://developers.zoom.us/docs/integrations/oauth/",
    "Use a Zoom user OAuth access token with meeting and webinar list permissions.", "/users/me/meetings?page_size=1", [
      read("list_meetings", "Review upcoming meetings.", "/users/me/meetings?type=upcoming&page_size=25"),
      read("list_webinars", "List your webinars.", "/users/me/webinars?page_size=25"),
    ]),
  service("asana", "Asana", projects, "https://app.asana.com/api/1.0", "https://app.asana.com/0/my-apps",
    "Generate a personal access token in the Asana developer console.", "/users/me", [
      read("list_workspaces", "Find workspaces.", "/workspaces?limit=25"),
      read("list_projects", "List workspace projects.", "/workspaces/{workspaceId}/projects?limit=25"),
      read("list_tasks", "Check project tasks, owners and due dates.", "/projects/{projectId}/tasks?limit=50&opt_fields=name,completed,due_on,assignee.name"),
    ]),
  service("clickup", "ClickUp", projects, "https://api.clickup.com/api/v2", "https://clickup.com/api",
    "Generate a personal API token in ClickUp Settings > Apps.", "/user", [
      read("list_workspaces", "Find authorized workspaces.", "/team"),
      read("list_tasks", "List tasks in a workspace.", "/team/{teamId}/task"),
      read("get_task", "Inspect a task by ID.", "/task/{taskId}"),
    ], raw),
  service("monday", "monday.com", projects, "https://api.monday.com/v2", "https://developer.monday.com/api-reference/docs/authentication",
    "Use your personal API token from the Developer Center.", { path: "", body: { query: "query { me { id } }" } }, [
      graph("list_boards", "List boards and their descriptions.", "query { boards(limit:25) { id name description } }"),
      graph("list_items", "Review recent board items.", "query { boards(limit:5) { name items_page(limit:10) { items { id name updated_at } } } }"),
    ], raw),
  service("linear", "Linear", projects, "https://api.linear.app/graphql", "https://linear.app/settings/api",
    "Create a personal API key limited to Read.", { path: "", body: { query: "query { viewer { id } }" } }, [
      graph("list_issues", "See recent issues and owners.", "query { issues(first:25) { nodes { identifier title state { name } assignee { name } url } } }"),
      graph("list_projects", "Review projects and target dates.", "query { projects(first:25) { nodes { id name description targetDate url } } }"),
    ], raw),
  service("hubspot", "HubSpot", sales, "https://api.hubapi.com/crm/v3/objects", "https://developers.hubspot.com/docs/guides/apps/private-apps/overview",
    "Use an access token with read scopes for contacts, companies and deals.", "/contacts?limit=1", [
      read("list_contacts", "Look up recent contacts.", "/contacts?limit=25"),
      read("list_companies", "List companies.", "/companies?limit=25"),
      read("list_deals", "Track deal amounts and pipeline stages.", "/deals?limit=25&properties=dealname,amount,dealstage,closedate"),
    ]),
  service("stripe", "Stripe", "Finance", "https://api.stripe.com/v1", "https://dashboard.stripe.com/apikeys",
    "Use a restricted read key with invoices and balance access. Do not use a secret admin key.", "/balance", [
      read("get_balance", "Check available and pending balances.", "/balance"),
      read("list_invoices", "Review recent invoices.", "/invoices?limit=10"),
    ]),
  service("intercom", "Intercom", sales, "https://api.intercom.io", "https://developers.intercom.com/",
    "Use an access token for a US workspace with read access to conversations and contacts.", "/me", [
      read("list_conversations", "Review recent conversations.", "/conversations?per_page=15"),
      read("get_conversation", "Read a support thread by ID.", "/conversations/{conversationId}"),
      read("list_contacts", "Find customer records.", "/contacts?per_page=20"),
    ]),
  service("typeform", "Typeform", marketing, "https://api.typeform.com", "https://admin.typeform.com/account#/section/tokens",
    "Use a personal token with forms:read and responses:read.", "/forms?page_size=1", [
      read("list_forms", "Find forms and surveys.", "/forms?page_size=20"),
      read("list_responses", "Read recent survey responses.", "/forms/{formId}/responses?page_size=15"),
    ]),
  service("webflow", "Webflow", marketing, "https://api.webflow.com/v2", "https://developers.webflow.com/data/docs/authentication",
    "Use a site token with read permissions for sites, pages and CMS collections.", "/sites", [
      read("list_sites", "Find sites.", "/sites"),
      read("list_pages", "Review website pages.", "/sites/{siteId}/pages?limit=25"),
      read("list_collections", "Inspect CMS collections.", "/sites/{siteId}/collections"),
    ]),
  service("resend", "Resend", marketing, "https://api.resend.com", "https://resend.com/api-keys",
    "Use an API key authorized to list email and domain metadata. Sending-only keys cannot read data.", "/domains", [
      read("list_emails", "Review email delivery status.", "/emails?limit=20"),
      read("list_domains", "Check verified sending domains.", "/domains"),
    ]),
  service("github", "GitHub", engineering, "https://api.github.com", "https://github.com/settings/personal-access-tokens",
    "Use a fine-grained token with read access to issues and pull requests on selected repositories.", "/user", [
      read("list_repositories", "List recently updated repositories.", "/user/repos?sort=updated&per_page=15"),
      read("search_issues", "Search issues and pull requests.", "/search/issues?per_page=15", "q"),
      read("list_pulls", "Inspect open pull requests.", "/repos/{owner}/{repo}/pulls?per_page=10"),
    ]),
  service("circleci", "CircleCI", engineering, "https://circleci.com/api/v2", "https://circleci.com/account/api",
    "Generate a personal API token for CircleCI Cloud.", "/me", [
      read("list_pipelines", "Find recent pipelines by VCS (gh or bb), organization and repository.", "/project/{vcs}/{organization}/{repo}/pipeline"),
      read("list_workflows", "Review pipeline workflows.", "/pipeline/{pipelineId}/workflow"),
    ], { "Circle-Token": "{token}" }),
  service("vercel", "Vercel", cloud, "https://api.vercel.com", "https://vercel.com/account/tokens",
    "Use an access token scoped to the intended account.", "/v2/user", [
      read("list_deployments", "Check deployment states.", "/v6/deployments?limit=15"),
      read("list_domains", "Find registered domains.", "/v5/domains?limit=20"),
    ]),
  service("netlify", "Netlify", cloud, "https://api.netlify.com/api/v1", "https://app.netlify.com/user/applications",
    "Generate a personal access token under Applications.", "/user", [
      read("list_sites", "Find sites and their URLs.", "/sites?per_page=10"),
      read("list_deploys", "Inspect recent deploys by site ID.", "/sites/{siteId}/deploys?per_page=10"),
    ]),
  service("cloudflare", "Cloudflare", cloud, "https://api.cloudflare.com/client/v4", "https://dash.cloudflare.com/profile/api-tokens",
    "Use a scoped user token with Zone Read and DNS Read.", "/user/tokens/verify", [
      read("list_zones", "Review domains and status.", "/zones?per_page=20"),
      read("list_records", "Inspect DNS records for a zone.", "/zones/{zoneId}/dns_records?per_page=25"),
    ]),
  service("digitalocean", "DigitalOcean", cloud, "https://api.digitalocean.com/v2", "https://cloud.digitalocean.com/account/api/tokens",
    "Generate a read-only personal token with access to projects and droplets.", "/projects?per_page=1", [
      read("list_projects", "List cloud projects.", "/projects?per_page=25"),
      read("list_droplets", "Check Droplet sizes and running status.", "/droplets?per_page=15"),
    ]),
  service("pagerduty", "PagerDuty", cloud, "https://api.pagerduty.com", "https://support.pagerduty.com/main/docs/api-access-keys",
    "Use a US user API key with read access to incidents and schedules.", "/users/me", [
      read("list_incidents", "Track unresolved incidents.", "/incidents?statuses[]=triggered&statuses[]=acknowledged&limit=20"),
      read("list_oncalls", "See who is on call.", "/oncalls?limit=20"),
    ], { Authorization: "Token token={token}", Accept: "application/vnd.pagerduty+json;version=2" }),
  service("discord", "Discord", "Communication", "https://discord.com/api/v10", "https://discord.com/developers/docs/topics/oauth2",
    "Use a Discord OAuth2 bearer access token with identify and guilds. Never paste a Discord session token.", "/users/@me", [
      read("get_profile", "Inspect your user profile.", "/users/@me"),
      read("list_servers", "List the servers you belong to.", "/users/@me/guilds?limit=30"),
    ]),
  service("coda", "Coda", office, "https://coda.io/apis/v1", "https://coda.io/account",
    "Generate a read-only token under API settings for selected docs.", "/whoami", [
      read("search_docs", "Find documents by name.", "/docs?limit=20", "query"),
      read("list_tables", "Explore tables in a document.", "/docs/{docId}/tables?limit=30"),
      read("list_rows", "Inspect rows in a table.", "/docs/{docId}/tables/{tableId}/rows?limit=20"),
    ]),
];
