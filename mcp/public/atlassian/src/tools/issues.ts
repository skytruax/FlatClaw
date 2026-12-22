import { z } from "zod";
import { api, csv, fail, issue, limit, project, short, start, text, type Tools } from "../tool-helpers.js";
import type { JiraApiClient } from "../jira-client.js";

interface Person { displayName?: string; accountId?: string; emailAddress?: string }
interface Issue {
  id?: string; key?: string; names?: Record<string, string>; changelog?: unknown;
  fields?: Record<string, unknown> & {
    status?: { name: string; statusCategory?: { name: string } }; issuetype?: { name: string };
    project?: { key: string; name: string }; priority?: { name: string }; assignee?: Person; reporter?: Person;
    components?: { name: string }[]; parent?: { key: string; fields?: { summary?: string } };
  };
}
interface Search { issues?: Issue[]; nextPageToken?: string; isLast?: boolean; names?: Record<string, string> }
interface History { created: string; items: { field: string; fromString: string; toString: string }[] }
const defaults = csv("summary,status,assignee,reporter,priority,issuetype,project,labels,components,parent,duedate,description,created,updated");
const key = { issue_key: issue };
const person = (p?: Person) => p ? { accountId: p.accountId, name: p.displayName, email: p.emailAddress } : null;

function plain(adf: unknown): string {
  if (!adf || typeof adf !== "object") return typeof adf === "string" ? adf : "";
  const node = adf as { type: string; text?: string; content?: unknown[] };
  if (node.type === "hardBreak") return "\n";
  return node.text ?? node.content?.map(plain).join(node.type === "doc" ? "\n\n" : "") ?? "";
}

function summary(i: Issue) {
  const f = i.fields ?? {};
  return { id: i.id, key: i.key, summary: f.summary, description: plain(f.description), status: f.status?.name,
    statusCategory: f.status?.statusCategory?.name, issueType: f.issuetype?.name, project: f.project ?? null,
    priority: f.priority?.name, assignee: person(f.assignee), reporter: person(f.reporter), labels: f.labels ?? [],
    components: f.components?.map(c => c.name) ?? [], parent: f.parent ? { key: f.parent.key, summary: f.parent.fields?.summary } : null,
    created: f.created, updated: f.updated, dueDate: f.duedate, changelog: i.changelog };
}

function display(i: Issue, names = i.names) {
  if (!names) return i;
  const entries = Object.entries(i.fields ?? {});
  const labels = entries.map(([k]) => k.startsWith("customfield_") ? names[k] ?? k : k);
  return { ...i, fields: Object.fromEntries(entries.map(([k, v], index) => {
    const name = labels[index];
    return [labels.indexOf(name) === labels.lastIndexOf(name) ? name : k, v];
  })) };
}

// Enhanced Cloud search is cursor-only. Walk bounded pages for callers
// using the session's start_at compatibility argument.
async function search(client: JiraApiClient, query: object, pageSize: number, offset = 0, token?: string) {
  if (offset && token) fail("Use start_at or page_token, not both");
  for (let n = 0; n < 20; n++) {
    const result: Search = await client.query(`${api}/search/jql`, {
      ...query, maxResults: offset ? Math.min(100, offset) : pageSize, nextPageToken: token,
    });
    if (!offset) return result;
    if (!result.nextPageToken) return { issues: [], isLast: true } as Search;
    offset -= result.issues?.length ?? 0;
    token = result.nextPageToken;
  }
  return fail("Offset too large; use the next page token");
}

async function epic(client: JiraApiClient, parent: string, max: number, children: boolean) {
  const issues: Issue[] = [];
  let cursor: string | undefined;
  do {
    const result: Search = await search(client, { jql: `parent = "${parent}"`, fields: ["status", "assignee", "issuetype"] },
      Math.min(max - issues.length, 100), 0, cursor);
    issues.push(...(result.issues ?? []));
    cursor = result.nextPageToken;
    if (!result.issues?.length) break;
  } while (cursor && issues.length < max);
  const counts = (fn: (i: Issue) => string | undefined) => {
    const map = new Map<string, number>();
    for (const item of issues) {
      const name = fn(item) ?? "Unassigned";
      map.set(name, (map.get(name) ?? 0) + 1);
    }
    return Object.fromEntries(map);
  };
  const done = issues.filter(i => i.fields?.status?.statusCategory?.name === "Done").length;
  return { total: issues.length, truncated: !!cursor, by_status: counts(i => i.fields?.status?.name),
    by_type: counts(i => i.fields?.issuetype?.name), by_assignee: counts(i => i.fields?.assignee?.displayName),
    completion_percent: issues.length ? Math.round(100 * done / issues.length) : 0,
    children: children ? issues.map(i => ({ key: i.key, status: i.fields?.status?.name, assignee: i.fields?.assignee?.displayName })) : undefined };
}

export function registerIssueTools(server: Tools) {
  const fields = z.array(short).max(200).optional();
  server.read("search_issues", "Search issues by JQL with next_page_token pagination.", {
    jql: text, max: limit, next_page_token: text.optional(), fields,
  }, async (a, c) => {
    const r = await search(c, { jql: a.jql, fields: a.fields ?? defaults }, a.max ?? 50, 0, a.next_page_token);
    return { issues: r.issues?.map(i => ({ ...summary(i), fields: a.fields && i.fields })) ?? [], next_page_token: r.nextPageToken ?? null, is_last: r.isLast ?? !r.nextPageToken };
  });
  server.read("approximate_issue_count", "Approximate count matching JQL.", { jql: text }, async ({ jql }, c) => {
    const result = await c.query<{ count?: number }>(`${api}/search/approximate-count`, { jql });
    return { count: result.count ?? 0, jql };
  });
  server.read("jira_search", "Search Jira by JQL, returning fields and a Cloud nextPageToken.", {
    jql: text, fields: text.optional(), limit, start_at: start, projects_filter: text.optional(), expand: short.optional(),
    page_token: text.optional(), use_display_names: z.boolean().optional(),
  }, async (a, c) => {
    let jql = a.jql;
    if (a.projects_filter) {
      const keys = csv(a.projects_filter).map(v => project.parse(v));
      const sort = /\border\s+by\b/i.exec(jql)?.index ?? jql.length;
      jql = `project in (${keys.join(",")}) AND (${jql.slice(0, sort)}) ${jql.slice(sort)}`.trim();
    }
    const expand = [a.expand, a.use_display_names && "names"].filter(Boolean).join(",") || undefined;
    const r = await search(c, { jql, fields: a.fields ? csv(a.fields) : defaults, expand }, a.limit ?? 50, a.start_at, a.page_token);
    return a.use_display_names ? { ...r, issues: r.issues?.map(i => display(i, r.names)) } : r;
  });
  server.read("jira_get_project_issues", "List issues in a project.", { project_key: project, limit, start_at: start, page_token: text.optional() },
    (a, c) => search(c, { jql: `project = "${a.project_key}"`, fields: defaults }, a.limit ?? 50, a.start_at, a.page_token));
  server.read("get_issue", "Get a Jira issue summary, optionally including fields and changelog.", {
    ...key, fields, include_changelog: z.boolean().optional(),
  }, async (a, c) => {
    const i = await c.get<Issue>(`${api}/issue/${a.issue_key}`, { fields: a.fields?.join(",") ?? "*all", expand: a.include_changelog ? "changelog" : undefined });
    return { ...summary(i), fields: a.fields && i.fields };
  });
  server.read("jira_get_issue", "Read issue fields with optional related sections and epic progress.", {
    ...key, fields: text.optional(), expand: short.optional(), properties: text.optional(), comment_limit: z.int().min(0).max(100).optional(),
    include: short.optional().describe("CSV: all,remote_links,transitions,watchers,changelog,comments,worklogs,epic_summary"),
    epic_summary_children: z.boolean().optional(), max_epic_children: z.int().min(1).max(500).optional(),
    use_display_names: z.boolean().optional(), update_history: z.literal(false).optional(),
  }, async (a, c) => {
    const path = `${api}/issue/${a.issue_key}`;
    const parts = csv(a.include ?? "");
    const has = (s: string) => parts.includes("all") || parts.includes(s);
    const expand = [a.expand, has("changelog") && "changelog", has("transitions") && "transitions", a.use_display_names && "names"].filter(Boolean).join(",");
    const i = await c.get<Issue>(path, { fields: a.fields ?? "*all", expand: expand || undefined, properties: a.properties, updateHistory: false });
    const extra: Record<string, unknown> = {};
    if (has("remote_links")) extra.remote_links = await c.get(`${path}/remotelink`);
    if (has("watchers")) extra.watchers = await c.get(`${path}/watchers`);
    if (has("worklogs")) extra.worklogs = await c.get(`${path}/worklog`);
    if (has("comments") || a.comment_limit) extra.comments = await c.get(`${path}/comment`, { maxResults: a.comment_limit || 50 });
    if (has("epic_summary") && i.fields?.issuetype?.name === "Epic") extra.epic_summary = await epic(c, a.issue_key, a.max_epic_children ?? 500, !!a.epic_summary_children);
    return { ...(a.use_display_names ? display(i) : i), ...extra };
  });
  server.read("jira_batch_get_changelogs", "Bulk Jira changelogs, optionally filtered by field IDs and limited per issue.", {
    issue_ids_or_keys: text, fields: text.optional(), limit: z.int().min(-1).max(10_000).optional(), page_token: text.optional(),
  }, async (a, c) => {
    const issueIdsOrKeys = z.array(issue).min(1).max(1000).parse(csv(a.issue_ids_or_keys));
    const fieldIds = a.fields ? z.array(short).max(10).parse(csv(a.fields)) : undefined;
    const results = new Map<string, History[]>();
    let nextPageToken = a.page_token;
    for (let n = 0; n < 20; n++) {
      const r = await c.query<{ issueChangeLogs?: { issueId: string; changeHistories: History[] }[]; nextPageToken?: string }>(
        `${api}/changelog/bulkfetch`, { issueIdsOrKeys, fieldIds, nextPageToken, maxResults: 1000 });
      for (const row of r.issueChangeLogs ?? []) {
        const histories = results.get(row.issueId) ?? [];
        const count = a.limit == null || a.limit < 0 ? undefined : Math.max(0, a.limit - histories.length);
        histories.push(...row.changeHistories.slice(0, count));
        results.set(row.issueId, histories);
      }
      nextPageToken = r.nextPageToken;
      if (!nextPageToken) break;
    }
    return { issueChangeLogs: [...results].map(([issueId, changeHistories]) => ({ issueId, changeHistories })), nextPageToken };
  });
  server.read("jira_get_issue_dates", "Read dates, status transitions and time in each status (milliseconds).", {
    ...key, include_status_changes: z.boolean().optional(), include_status_summary: z.boolean().optional(),
  }, async (a, c) => {
    const path = `${api}/issue/${a.issue_key}`;
    const { fields = {} } = await c.get<Issue>(path, { fields: "created,updated,duedate,resolutiondate,status" });
    if (!a.include_status_summary && !a.include_status_changes) return fields;
    const changes: { at: string; from: string; to: string }[] = [];
    let startAt = 0;
    for (let n = 0; n < 20; n++) {
      const r = await c.get<{ values?: History[]; isLast?: boolean; total?: number }>(`${path}/changelog`, { startAt, maxResults: 100 });
      for (const h of r.values ?? []) for (const item of h.items) {
        if (item.field === "status") changes.push({ at: h.created, from: item.fromString, to: item.toString });
      }
      startAt += r.values?.length ?? 0;
      if (!r.values?.length || r.isLast || startAt >= (r.total ?? Infinity)) break;
      if (n === 19) fail("Changelog too large for complete status summary");
    }
    const durations = new Map<string, number>();
    let since = Date.parse(String(fields.created));
    function add(name: string, at: number) {
      durations.set(name, (durations.get(name) ?? 0) + Math.max(0, at - since));
      since = at;
    }
    for (const event of changes) add(event.from, Date.parse(event.at));
    if (fields.status) add(fields.status.name, Date.now());
    return { ...fields, status_changes: a.include_status_changes ? changes : undefined,
      status_duration_ms: a.include_status_summary ? Object.fromEntries(durations) : undefined };
  });
  server.read("jira_get_issue_watchers", "List issue watchers.", key, (a, c) => c.get(`${api}/issue/${a.issue_key}/watchers`));
  server.read("jira_get_worklog", "Read issue worklogs.", { ...key, start_at: start, limit },
    (a, c) => c.get(`${api}/issue/${a.issue_key}/worklog`, { startAt: a.start_at, maxResults: a.limit }));
  server.read("list_comments", "List issue comments with plain text, authors and timestamps.", { ...key, max: limit, start_at: start }, async (a, c) => {
    const r = await c.get<{ comments?: { author: Person; body: unknown }[] }>(`${api}/issue/${a.issue_key}/comment`, { maxResults: a.max ?? 50, startAt: a.start_at });
    return r.comments?.map(item => ({ ...item, author: item.author?.displayName, authorEmail: item.author?.emailAddress, body: plain(item.body) })) ?? [];
  });
  server.read("list_issue_links", "List inward and outward issue links.", key, async (a, c) =>
    (await c.get<Issue>(`${api}/issue/${a.issue_key}`, { fields: "issuelinks" })).fields?.issuelinks ?? []);
  for (const name of ["list_link_types", "jira_get_link_types"]) {
    server.read(name, "Discover issue link types by name.", { name_filter: short.optional() }, async (a, c) => {
      const r = await c.get<{ issueLinkTypes?: { name: string }[] }>(`${api}/issueLinkType`);
      return r.issueLinkTypes?.filter(t => t.name.toLowerCase().includes(a.name_filter?.toLowerCase() ?? "")) ?? [];
    });
  }
  for (const name of ["list_transitions", "jira_get_transitions"]) {
    server.read(name, "List available issue transitions and optionally required fields.", { ...key, expand_fields: z.boolean().optional() }, async (a, c) => {
      const r = await c.get<{ transitions?: { to?: { name: string; statusCategory?: { name: string } } }[] }>(`${api}/issue/${a.issue_key}/transitions`,
        { expand: a.expand_fields ? "transitions.fields" : undefined });
      return r.transitions?.map(t => ({ ...t, toStatus: t.to?.name, toCategory: t.to?.statusCategory?.name })) ?? [];
    });
  }
}
