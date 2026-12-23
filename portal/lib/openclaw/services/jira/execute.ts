import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@/lib/db/client";
import { jiraBinding, readJiraCredential } from "@/lib/credentials/jira";
import { readJson } from "@/lib/flatcode/completion";
import { reportFailure } from "@/lib/http/failure";
import { isServiceEnabled } from "../../managed-mcp";
import { providerJson } from "../provider-api";
import { JiraRejection } from "./rejection";

const api = "/rest/api/3";
const wiki = "/wiki/api/v2";
const id = z.string().regex(/^\d{1,24}$/);
const issue = z.string().regex(/^(?:[A-Za-z][A-Za-z0-9_]{0,63}-)?\d{1,24}$/);
const account = z.string().regex(/^[A-Za-z0-9_:-]{1,128}$/);
const short = z.string().min(1).max(255);
const text = z.string().min(1).max(32_767);
const duration = z.string().max(64).regex(/^\d+[wdhm](?:\s+\d+[wdhm])*$/);
const started = z.string().regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:?\d\d)$/).optional();
const visibility = z.strictObject({ type: z.enum(["group", "role"]), value: short }).optional();
const ref = z.union([z.strictObject({ id }), z.strictObject({ name: short })]);
const user = z.strictObject({ accountId: account });
const option = z.union([text, z.number(), z.boolean(), ref, user,
  z.strictObject({ value: short, child: z.strictObject({ value: short }).optional() })]);
const custom = z.union([option, z.array(option).max(100), z.null()]);
const supported = (value: object) => Object.keys(value).every(k =>
  /^(?:summary|description|environment|assignee|reporter|duedate|parent|labels|priority|resolution|components|fixVersions|versions|timetracking|customfield_\d+)$/.test(k));
const fields = z.object({
  summary: short, description: text.nullable(), environment: text.nullable(), labels: z.array(short).max(100),
  assignee: user.nullable(), reporter: user, duedate: z.iso.date().nullable(), parent: z.strictObject({ key: issue }).nullable(),
  priority: ref, resolution: ref.nullable(), components: z.array(ref).max(100), fixVersions: z.array(ref).max(100),
  versions: z.array(ref).max(100), timetracking: z.strictObject({ originalEstimate: duration.optional(), remainingEstimate: duration.optional() }),
}).partial().catchall(custom).refine(supported);

// Validate independently of the composer. Older proposals can contain bare
// names in additional_fields. Only an explicit id selects a component/version by ID.
const line = z.string().trim().min(1).max(255).regex(/^[^\p{Cc}]+$/u);
const createId = z.union([z.string().regex(/^[1-9]\d{0,23}$/), z.int().positive()]).transform(String);
const createRef = z.union([line.transform(name => ({ name })), z.strictObject({ name: line }), z.strictObject({ id: createId })]);
const list = (value: unknown) => typeof value === "string" ? value.split(",", 101) : value;
const refs = z.preprocess(list, z.array(createRef).max(100)).optional();
const create = z.strictObject({
  project_key: z.string().trim().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/).toUpperCase(),
  issue_type: z.union([line, z.int().positive()]).transform(String)
    .refine(v => !/^\d+$/.test(v) || createId.safeParse(v).success),
  fields: z.object({
    ...fields.shape, summary: line, priority: createRef.optional(), resolution: createRef.nullish(),
    labels: z.preprocess(list, z.array(line.regex(/^\S+$/)).max(100)).optional(),
    components: refs, fixVersions: refs, versions: refs,
    parent: z.union([z.strictObject({ id: createId }), z.strictObject({ key: issue.regex(/(?:^|-)[1-9]\d*$/) }).transform(({ key }) =>
      /^\d+$/.test(key) ? { id: key } : { key })]).nullish(),
  }).catchall(custom).refine(supported),
});
const storage = z.string().min(1).max(250_000).refine(s => !s.replace(
  /<\/?(?:p|h[1-6]|strong|b|i|em|u|s|del|blockquote|ol|ul|li|code|pre|br|hr|table|thead|tbody|tr|td|th|a)\s*\/?>|<a href="https:\/\/[^"<>\s]+">/gi, "").includes("<"));
const page = { page_id: id, body: storage };
const edit = { ...page, version: z.int().min(1).max(2_147_483_646), minor: z.boolean().optional(), message: short.optional() };
const section = z.strictObject({ ...edit, heading_text: short, begin: z.int().positive(), end: z.int().positive() });

function adf(value: string, formatted = false) {
  return { version: 1, type: "doc", content: value.split(/\r\n?|\n/).map(line => {
    // Blank paragraphs have no inline nodes. Never accept caller-supplied
    // ADF, mentions, links or embeds in place of reviewed text.
    if (!formatted || !line) return { type: "paragraph", content: line ? [{ type: "text", text: line }] : [] };
    const heading = /^(#{1,6})[ \t]+(\S.*)$/.exec(line);
    const parts = (heading?.[2] ?? line).split(/(`[^`]+`|\*\*[^*]+\*\*)/);
    const content = parts.flatMap((part, index) => {
      if (!part) return [];
      if (index % 2 === 0) return [{ type: "text", text: part }];
      const code = part.startsWith("`");
      return [{ type: "text", text: part.slice(code ? 1 : 2, code ? -1 : -2), marks: [{ type: code ? "code" : "strong" }] }];
    });
    return heading ? { type: "heading", attrs: { level: heading[1].length }, content } : { type: "paragraph", content };
  }) };
}

function jiraFields(data: z.output<typeof fields> | z.output<typeof create>["fields"], formatted = false) {
  return { ...data, description: data.description ? adf(data.description, formatted) : data.description,
    environment: data.environment ? adf(data.environment, formatted) : data.environment };
}

function invalid(): never { throw new Error("Invalid Atlassian approval"); }

function updatePage(a: z.output<z.ZodObject<typeof edit>>, title: string, parentId?: string) {
  return { method: "PUT", path: `${wiki}/pages/${a.page_id}`, json: {
    id: a.page_id, title, status: "current", parentId, body: { representation: "storage", value: a.body },
    version: { number: a.version + 1, message: a.message, minorEdit: a.minor },
  } };
}

// A section approval cannot supply a replacement for the whole page. Re-read
// the reviewed version and fail closed on ambiguous boundaries or stale data.
function replaceSection(a: z.output<typeof section>, current: unknown) {
  const p = z.object({ id, title: short, version: z.object({ number: z.int() }),
    body: z.object({ storage: z.object({ value: z.string() }) }) }).parse(current);
  if (p.id !== a.page_id || p.title === a.heading_text || p.version.number !== a.version) invalid();
  const source = p.body.storage.value;
  const headings = [...source.matchAll(/<h([1-6])(?:\s[^>]*)?>([\s\S]*?)<\/h\1>/g)];
  const hits = headings.filter(h => h[2].replace(/<[^>]*>/g, "").replaceAll("&amp;", "&").trim() === a.heading_text);
  const h = hits[0];
  if (hits.length !== 1 || h.index! + h[0].length !== a.begin || a.end < a.begin || a.end > source.length) invalid();
  const next = headings.find(n => n.index! >= a.begin && n[1] <= h[1]);
  const end = next?.index ?? source.length;
  // Allow the parser to stop at an enclosing macro/layout *before* the next
  // heading, but never cut through it or consume a subsequent heading.
  if (a.end !== end && (!next || a.end > end || !/^<ac:(?:structured-macro|layout)\b/.test(source.slice(a.end)))) invalid();
  return updatePage({ ...a, body: source.slice(0, a.begin) + a.body + source.slice(a.end) }, p.title);
}

type RequestPlan = { method: string; path: string; json?: unknown; createProject?: string };

// Never replay a transcript-supplied method, URL, headers, or raw API body.
async function plan(tool: string, args: unknown, readPage: (id: string) => Promise<unknown>): Promise<RequestPlan> {
  switch (tool) {
    case "delete_attachment": {
      const a = z.strictObject({ attachment_id: id }).parse(args);
      return { method: "DELETE", path: `${api}/attachment/${a.attachment_id}` };
    }
    case "create_issue": case "jira_create_issue": {
      const result = create.safeParse(args);
      if (!result.success) {
        const field = result.error.issues[0]?.path[0];
        throw new JiraRejection(field === "project_key" ? "jira_project" : field === "issue_type" ? "jira_type" : "jira_fields");
      }
      const { project_key: key, issue_type: type, fields } = result.data;
      return { method: "POST", path: `${api}/issue`, createProject: key, json: { fields: { ...jiraFields(fields, true),
        project: { key }, issuetype: /^\d+$/.test(type) ? { id: type } : { name: type } } } };
    }
    case "update_issue": case "jira_update_issue": {
      const a = z.strictObject({ issue_key: issue, fields, comment: text.optional(), visibility, worklog: duration.optional(), started }).parse(args);
      if ((!a.comment && a.visibility) || (!a.worklog && a.started) || (!Object.keys(a.fields).length && !a.worklog && !a.comment)) invalid();
      return { method: "PUT", path: `${api}/issue/${a.issue_key}`, json: { fields: jiraFields(a.fields),
        update: a.comment || a.worklog ? {
          comment: a.comment ? [{ add: { body: adf(a.comment), visibility: a.visibility } }] : undefined,
          worklog: a.worklog ? [{ add: { timeSpent: a.worklog, started: a.started } }] : undefined,
        } : undefined } };
    }
    case "assign_issue": case "jira_assign_issue": {
      const a = z.strictObject({ issue_key: issue, account_id: account.nullable() }).parse(args);
      return { method: "PUT", path: `${api}/issue/${a.issue_key}/assignee`, json: { accountId: a.account_id } };
    }
    case "jira_add_watcher": {
      const a = z.strictObject({ issue_key: issue, account_id: account }).parse(args);
      return { method: "POST", path: `${api}/issue/${a.issue_key}/watchers`, json: a.account_id };
    }
    case "add_comment": case "jira_add_comment": {
      const a = z.strictObject({ issue_key: issue, body: text, visibility, public: z.boolean().optional() }).parse(args);
      if (a.public !== undefined) {
        if (a.visibility) invalid();
        return { method: "POST", path: `/rest/servicedeskapi/request/${a.issue_key}/comment`, json: { body: a.body, public: a.public } };
      }
      return { method: "POST", path: `${api}/issue/${a.issue_key}/comment`, json: { body: adf(a.body), visibility: a.visibility } };
    }
    case "jira_edit_comment": {
      const a = z.strictObject({ issue_key: issue, comment_id: id, body: text, visibility }).parse(args);
      return { method: "PUT", path: `${api}/issue/${a.issue_key}/comment/${a.comment_id}`, json: { body: adf(a.body), visibility: a.visibility } };
    }
    case "add_worklog": case "jira_add_worklog": {
      const a = z.strictObject({ issue_key: issue, time_spent: duration, comment: text.optional(), started, remaining_estimate: duration.optional() }).parse(args);
      const query = a.remaining_estimate ? `?adjustEstimate=new&newEstimate=${encodeURIComponent(a.remaining_estimate)}` : "";
      return { method: "POST", path: `${api}/issue/${a.issue_key}/worklog${query}`,
        json: { timeSpent: a.time_spent, started: a.started, comment: a.comment && adf(a.comment) } };
    }
    case "create_issue_link": case "jira_create_issue_link": {
      const a = z.strictObject({ link_type: short, inward_issue_key: issue, outward_issue_key: issue, comment: text.optional(), visibility }).parse(args);
      if (a.visibility && !a.comment) invalid();
      return { method: "POST", path: `${api}/issueLink`, json: { type: { name: a.link_type },
        inwardIssue: { key: a.inward_issue_key }, outwardIssue: { key: a.outward_issue_key },
        comment: a.comment && { body: adf(a.comment), visibility: a.visibility } } };
    }
    case "transition_issue": case "jira_transition_issue": {
      const a = z.strictObject({ issue_key: issue, transition_id: id, fields, comment: text.optional() }).parse(args);
      return { method: "POST", path: `${api}/issue/${a.issue_key}/transitions`, json: { transition: { id: a.transition_id },
        fields: jiraFields(a.fields), update: a.comment && { comment: [{ add: { body: adf(a.comment) } }] } } };
    }
    case "confluence_create_page": {
      const a = z.strictObject({ space_id: id, title: short, parent_id: id.optional(), body: storage }).parse(args);
      return { method: "POST", path: `${wiki}/pages`, json: { spaceId: a.space_id, parentId: a.parent_id,
        title: a.title, status: "current", body: { representation: "storage", value: a.body } } };
    }
    case "confluence_update_page": {
      const a = z.strictObject({ ...edit, title: short, parent_id: id.optional() }).parse(args);
      return updatePage(a, a.title, a.parent_id);
    }
    case "confluence_update_page_section": {
      const a = section.parse(args);
      return replaceSection(a, await readPage(a.page_id));
    }
    case "confluence_add_comment": {
      const a = z.strictObject(page).parse(args);
      return { method: "POST", path: `${wiki}/footer-comments`, json: { pageId: a.page_id, body: { representation: "storage", value: a.body } } };
    }
    case "confluence_reply_to_comment": {
      const a = z.strictObject({ comment_id: id, inline: z.boolean(), body: storage }).parse(args);
      return { method: "POST", path: `${wiki}/${a.inline ? "inline" : "footer"}-comments`,
        json: { parentCommentId: a.comment_id, body: { representation: "storage", value: a.body } } };
    }
    case "confluence_add_label": {
      const a = z.strictObject({ page_id: z.string().regex(/^(?:att)?\d{1,24}$/), name: z.string().regex(/^[a-z0-9_.-]{1,128}$/) }).parse(args);
      return { method: "POST", path: `/wiki/rest/api/content/${a.page_id}/label`, json: [{ prefix: "global", name: a.name }] };
    }
    default: return invalid();
  }
}

// Older proposals (including URL-based attachment deletes) cannot prove
// which account composed them. Require a fresh proposal after upgrading.
const envelope = z.strictObject({ workspace: short, binding: z.string().regex(/^[a-f0-9]{64}$/),
  tool: short, args: z.record(z.string(), z.unknown()) });

// Only the status and known Jira field keys can select guidance. Never log
// provider diagnostics or follow the URL from a create response.
async function createReceipt(send: () => Promise<Response>, project: string, workspace: string) {
  let status: number | undefined;
  try {
    const response = await send();
    status = response.status;
    if (status === 400 || status === 422) {
      const { errors } = z.object({ key: z.never().optional(), id: z.never().optional(),
        errors: z.record(z.string(), z.unknown()).optional() }).parse(await readJson(response, 64 * 1024));
      if (errors && Object.hasOwn(errors, "project")) throw new JiraRejection("jira_project");
      if (errors && Object.hasOwn(errors, "issuetype")) throw new JiraRejection("jira_type");
      throw new JiraRejection("jira_fields");
    }
    if (status !== 200 && status !== 201) {
      await response.body?.cancel();
      if (status === 401 || status === 403) throw new JiraRejection("jira_access");
      if (status === 429) throw new JiraRejection("jira_limit");
      reportFailure("Jira issue creation could not be confirmed", { status });
      return null;
    }
    const { key } = z.object({ key: z.string().regex(/^[A-Z][A-Z0-9_]{0,63}-[1-9]\d{0,23}$/),
      errors: z.strictObject({}).optional(), errorMessages: z.tuple([]).optional(), error: z.never().optional(),
    }).parse(await readJson(response, 64 * 1024));
    if (key.split("-")[0] !== project) invalid();
    return { summary: `Created Jira issue [${key}](${workspace}/browse/${key}).` };
  } catch (error) {
    if (error instanceof JiraRejection) throw error;
    // A transport failure or an ambiguous receipt may follow a successful
    // POST. Do not throw a retryable exception in the transcript queue.
    reportFailure("Jira issue creation could not be confirmed", { status });
    return null;
  }
}

export async function executeJiraApproval(input: {
  kind: string; composedRequest: unknown; requestedByAgentId?: string; targetUserId?: string; approverUserId?: string;
  canDispatch?: () => Promise<boolean>;
}): Promise<{ summary: string } | null> {
  if (!input.requestedByAgentId || !input.approverUserId || !input.composedRequest ||
      Buffer.byteLength(JSON.stringify(input.composedRequest)) > 512 * 1024) invalid();
  const parsed = envelope.safeParse(input.composedRequest);
  if (!parsed.success) invalid();
  const req = parsed.data;
  if (req.tool !== input.kind) invalid();
  const { requestedByAgentId, approverUserId } = input;
  const owner = () => db.select({ id: schema.users.id }).from(schema.users)
    .where(eq(schema.users.agentId, requestedByAgentId)).get()?.id;
  if (owner() !== approverUserId || (input.targetUserId !== undefined && input.targetUserId !== approverUserId) ||
      !await isServiceEnabled("jira")) invalid();
  const creds = await readJiraCredential(approverUserId, req.binding);
  if (!creds || req.workspace !== creds.workspaceUrl) invalid();
  const authorization = creds.auth === "oauth" ? `Bearer ${creds.accessToken}`
    : `Basic ${Buffer.from(`${creds.email}:${creds.apiToken}`).toString("base64")}`;
  const headers = { Authorization: authorization, Accept: "application/json" };
  const endpoint = (path: string) => {
    if (!/^\/(?:rest\/(?:api\/3|servicedeskapi)|wiki\/(?:api\/v2|rest\/api))\//.test(path)) invalid();
    const product = path.startsWith("/wiki/") ? "confluence" : "jira";
    const base = creds.auth === "oauth" ? `https://api.atlassian.com/ex/${product}/${creds.cloudId}` : creds.workspaceUrl;
    return new URL(base + path);
  };
  // Refresh and the section re-read can straddle a disconnect or switch.
  const active = async () => await isServiceEnabled("jira") && owner() === approverUserId && jiraBinding(approverUserId) === req.binding;
  const { method, path, json, createProject } = await plan(req.tool, req.args, async pageId => {
    if (!await active()) invalid();
    return providerJson(endpoint(`${wiki}/pages/${pageId}?body-format=storage`), { headers },
      creds.auth === "oauth" ? creds.accessToken : creds.apiToken).catch(invalid);
  });
  if ((input.canDispatch && !await input.canDispatch()) || !await active()) invalid();
  const url = endpoint(path);
  const send = () => fetch(url.href, {
    method, redirect: "error", credentials: "omit", cache: "no-store", signal: AbortSignal.timeout(15_000),
    headers: { ...headers, ...(json !== undefined && { "Content-Type": "application/json" }) }, body: JSON.stringify(json),
  });
  if (createProject) return createReceipt(send, createProject, creds.workspaceUrl);
  const response = await send();
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`Atlassian did not confirm approved action (${response.status})`);
  }
  await response.body?.cancel();
  if (response.status === 202) return null;
  return { summary: `${req.tool}: ${method} ${path.split("?")[0]} (${response.status})` };
}
