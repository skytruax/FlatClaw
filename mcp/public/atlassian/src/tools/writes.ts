import { z } from "zod";
import { api, csv, fail, id, issue, short, text, type Tools } from "../tool-helpers.js";
import { account, accountId } from "./users.js";
import type { JiraApiClient } from "../jira-client.js";

const key = { issue_key: issue };
const json = z.union([text, z.record(z.string(), z.unknown())]);
const visibility = z.strictObject({ type: z.enum(["group", "role"]), value: short });
const duration = z.string().trim().max(64).regex(/^\d+[wdhm](?:\s+\d+[wdhm])*$/);
const time = z.string().regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:?\d\d)$/);
const common = {
  description: text.optional(), labels: z.array(short).max(100).optional(), priority_name: short.optional(),
  assignee_account_id: account.nullable().optional(), assignee: short.optional(), components: text.optional(),
  parent_key: issue.nullable().optional(), due_date: z.iso.date().nullable().optional(), additional_fields: json.optional(),
};

// Normalize before review, not after approval. The Portal independently
// validates these values again before building its one create request.
const line = short.regex(/^[^\p{Cc}]+$/u);
const createId = z.union([z.string().regex(/^[1-9]\d{0,23}$/), z.int().positive()]);
const reference = z.union([line, z.strictObject({ name: line }), z.strictObject({ id: createId })]);
const ref = reference.transform(value => typeof value === "string" ? { name: value } : "id" in value ? { id: String(value.id) } : value);
const list = (value: unknown) => typeof value === "string" ? value.split(",", 101) : value;
const refs = z.preprocess(list, z.array(ref).max(100));
const user = z.strictObject({ accountId: account });
const option = z.union([text, z.number(), z.boolean(), user, z.strictObject({ id }), z.strictObject({ name: short }),
  z.strictObject({ value: short, child: z.strictObject({ value: short }).optional() })]);
const createFields = z.object({
  summary: line, description: text.nullish(), environment: text.nullish(), duedate: z.iso.date().nullish(),
  labels: z.preprocess(list, z.array(line.regex(/^\S+$/)).max(100)).optional(),
  priority: ref.optional(), resolution: ref.nullish(), components: refs.optional(), fixVersions: refs.optional(), versions: refs.optional(),
  assignee: user.nullish(), reporter: user.optional(),
  parent: z.union([z.strictObject({ id: createId }).transform(({ id }) => ({ id: String(id) })),
    z.strictObject({ key: issue.regex(/(?:^|-)[1-9]\d*$/) }).transform(({ key }) => /^\d+$/.test(key) ? { id: key } : { key })]).nullish(),
  timetracking: z.strictObject({ originalEstimate: duration.optional(), remainingEstimate: duration.optional() }).optional(),
}).catchall(z.union([option, z.array(option).max(100), z.null()]));

function parse(value: z.infer<typeof json>) {
  return z.record(z.string(), z.unknown()).parse(typeof value === "string" ? JSON.parse(value) : value);
}

async function issueFields(a: z.output<z.ZodObject<typeof common>> & { summary?: string; fields?: z.infer<typeof json> }, c: JiraApiClient) {
  const fields = { ...a.fields && parse(a.fields), ...a.additional_fields && parse(a.additional_fields) };
  if (a.summary !== undefined) fields.summary = a.summary;
  if (a.description !== undefined) fields.description = a.description;
  if (a.labels) fields.labels = a.labels;
  if (a.priority_name) fields.priority = { name: a.priority_name };
  if (a.due_date !== undefined) fields.duedate = a.due_date;
  if (a.parent_key !== undefined) fields.parent = a.parent_key ? { key: a.parent_key } : null;
  if (a.components) fields.components = csv(a.components).map(name => ({ name }));
  if (a.assignee_account_id !== undefined) fields.assignee = a.assignee_account_id ? { accountId: a.assignee_account_id } : null;
  if (a.assignee) fields.assignee = { accountId: await accountId(c, a.assignee) };
  if (typeof fields.assignee === "string") fields.assignee = { accountId: await accountId(c, fields.assignee) };
  if (typeof fields.parent === "string") fields.parent = { key: issue.parse(fields.parent) };
  const allowed = /^(?:summary|description|environment|assignee|reporter|duedate|parent|labels|priority|resolution|components|fixVersions|versions|timetracking|customfield_\d+)$/;
  if (Object.keys(fields).some(k => !allowed.test(k))) fail("Unsupported issue field");
  return fields;
}

async function transition(c: JiraApiClient, key: string, value: string) {
  if (id.safeParse(value).success) return value;
  const response = await c.get<{ transitions: { id: string; name: string }[] }>(`${api}/issue/${key}/transitions`);
  const choices = response.transitions.filter(t => t.name.toLowerCase() === value.toLowerCase());
  if (choices.length !== 1) fail("Specify a unique available transition");
  return id.parse(choices[0].id);
}

export function registerWrites(server: Tools) {
  for (const prefix of ["", "jira_"]) {
    server.write(`${prefix}create_issue`, "Create a Jira issue; verify project key, issue type and required fields first, never guess; additional_fields accepts field JSON.", {
      ...common, project_key: z.string().trim().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/), summary: line,
      issue_type: z.union([line, z.int().positive()]).describe("Exact project issue type name or numeric ID"),
      labels: z.union([text, z.array(line).max(100)]).optional().describe("Array or CSV of labels without spaces"),
      components: z.union([text, z.array(reference).max(100)]).optional().describe("CSV names or array of names or {id} references"),
      priority: reference.optional(), environment: text.optional(),
    }, async ({ project_key, issue_type, additional_fields, priority_name, parent_key, due_date, assignee_account_id, ...direct }, c) => {
      const type = String(issue_type);
      if (/^\d+$/.test(type) && !createId.safeParse(type).success) fail("Specify a valid issue type ID");
      const fields = additional_fields ? parse(additional_fields) : {};
      const add = (field: string, value: unknown) => {
        if (value === undefined) return;
        if (Object.hasOwn(fields, field)) fail("Specify each issue field only once");
        fields[field] = value;
      };
      for (const [field, value] of Object.entries(direct)) add(field, value);
      add("priority", priority_name);
      add("parent", parent_key);
      add("duedate", due_date);
      add("assignee", assignee_account_id ? { accountId: assignee_account_id } : assignee_account_id);
      const checked = createFields.safeParse(await issueFields({ fields }, c));
      if (!checked.success) fail("Check Jira field values, including labels without spaces and exact component and version names or IDs");
      return { project_key: project_key.toUpperCase(), issue_type: type, fields: checked.data };
    });
    server.write(`${prefix}update_issue`, "Edit Jira fields; may append a comment or worklog in the same edit.", {
      ...key, ...common, summary: short.optional(), fields: json.optional(), comment: text.optional(), comment_visibility: json.optional(),
      worklog: duration.optional(), worklog_started: time.optional(),
    }, async (a, c) => {
      const fields = await issueFields(a, c);
      if (!Object.keys(fields).length && !a.comment && !a.worklog) fail("Specify an issue change");
      if ((a.comment_visibility && !a.comment) || (a.worklog_started && !a.worklog)) fail("Missing comment or worklog");
      return { issue_key: a.issue_key, fields, comment: a.comment, visibility: a.comment_visibility && visibility.parse(parse(a.comment_visibility)),
        worklog: a.worklog, started: a.worklog_started };
    });
    server.write(`${prefix}transition_issue`, "Transition an issue by ID or unique name with optional field values and comment.", {
      ...key, transition_id: short, fields: json.optional(), comment: text.optional(),
    }, async (a, c) => ({ issue_key: a.issue_key, transition_id: await transition(c, a.issue_key, a.transition_id),
      fields: await issueFields(a, c), comment: a.comment }));
    server.write(`${prefix}add_comment`, "Comment on an issue; public selects Jira Service Management request visibility.", {
      ...key, body: text, visibility: json.optional(), public: z.boolean().optional(),
    }, a => {
      if (a.public !== undefined && a.visibility) fail("Use public or visibility, not both");
      return { ...a, visibility: a.visibility && visibility.parse(parse(a.visibility)) };
    });
    server.write(`${prefix}add_worklog`, "Log Jira time, e.g. 1h 30m, with optional remaining estimate.", {
      ...key, time_spent: duration, started: time.optional(), started_iso: time.optional(), comment: text.optional(), remaining_estimate: duration.optional(),
    }, ({ started_iso, ...a }) => ({ ...a, started: a.started ?? started_iso }));
    server.write(`${prefix}create_issue_link`, "Create a directional Jira link by type name.", {
      inward_issue_key: issue, outward_issue_key: issue, type_name: short.optional(), link_type: short.optional(),
      comment: text.optional(), comment_visibility: json.optional(),
    }, a => {
      if (!a.comment && a.comment_visibility) fail("Missing link comment");
      return { inward_issue_key: a.inward_issue_key, outward_issue_key: a.outward_issue_key,
        link_type: a.link_type ?? a.type_name ?? fail("Specify a link type"), comment: a.comment,
        visibility: a.comment_visibility && visibility.parse(parse(a.comment_visibility)) };
    });
  }
  server.write("assign_issue", "Assign by account ID or null to unassign.", { ...key, account_id: account.nullable() }, a => a);
  server.write("jira_assign_issue", "Assign by exact identifier or null/empty string to unassign.", {
    ...key, assignee: z.string().trim().max(255).nullable(),
  }, async (a, c) => ({ issue_key: a.issue_key, account_id: a.assignee ? await accountId(c, a.assignee) : null }));
  server.write("jira_add_watcher", "Add a watcher to an issue by account ID.", { ...key, user_identifier: account },
    a => ({ issue_key: a.issue_key, account_id: account.parse(a.user_identifier.replace(/^accountid:/, "")) }));
  server.write("jira_edit_comment", "Update an existing Jira comment.", { ...key, comment_id: id, body: text, visibility: json.optional() },
    a => ({ ...a, visibility: a.visibility && visibility.parse(parse(a.visibility)) }));
}
