import { z } from "zod";
import { api, csv, fail, id, limit, project, short, start, text, type Tools } from "../tool-helpers.js";
import type { JiraApiClient } from "../jira-client.js";

interface Project { id: string; key: string; name: string; lead?: { displayName?: string }; projectTypeKey?: string; description?: string }
interface Field { fieldId: string; name: string; required?: boolean; schema?: { type?: string }; hasDefaultValue?: boolean }
interface Option { id: string; value: string; optionId?: string }
type Page<T> = { values?: T[]; isLast?: boolean; total?: number };

async function pages<T>(client: JiraApiClient, path: string, query = {}) {
  const values: T[] = [];
  for (let i = 0; i < 20; i++) {
    const page = await client.get<Page<T>>(path, { ...query, startAt: values.length, maxResults: 100 });
    values.push(...(page.values ?? []));
    if (!page.values?.length || page.isLast || values.length >= (page.total ?? Infinity) ||
        (page.total == null && page.isLast == null && page.values.length < 100)) return values;
  }
  return fail("Too many results; narrow the request");
}

export function registerProjectTools(server: Tools) {
  const key = { project_key: project };
  const page = { start_at: start, limit };
  server.read("list_projects", "List visible projects with optional search.", { query: short.optional(), max: limit, start_at: start }, async (a, c) => {
    const result = await c.get<Page<Project>>(`${api}/project/search`, {
      query: a.query, maxResults: a.max ?? 50, expand: "lead,description", startAt: a.start_at,
    });
    return (result.values ?? []).map(p => ({ id: p.id, key: p.key, name: p.name, type: p.projectTypeKey,
      lead: p.lead?.displayName, description: p.description }));
  });
  server.read("jira_get_all_projects", "List visible projects, up to 20 pages.", { include_archived: z.boolean().optional() },
    (a, c) => pages(c, `${api}/project/search`, { status: a.include_archived ? ["live", "archived"] : ["live"] }));
  server.read("jira_search_projects", "Find a project by name or key.", {
    query: short, max_results: limit, current_project_ids: short.optional(),
  }, async (a, c) => {
    const excluded = a.current_project_ids ? csv(a.current_project_ids).map(v => id.parse(v)) : undefined;
    if (!await c.usesOAuth()) return c.get(`${api}/project/picker`, { query: a.query, maxResults: a.max_results, currentProjectId: excluded });
    const result = await c.get<Page<Project>>(`${api}/project/search`, { query: a.query, maxResults: a.max_results });
    return { ...result, values: result.values?.filter(p => !excluded?.includes(p.id)) };
  });
  server.read("get_project", "Fetch project metadata by key.", key, (a, c) => c.get(`${api}/project/${a.project_key}`));
  for (const [name, resource] of Object.entries({
    list_project_statuses: "statuses", list_project_components: "components", list_project_versions: "versions",
    jira_get_project_components: "components", jira_get_project_versions: "versions",
  })) server.read(name, `List project ${resource}.`, key, (a, c) => c.get(`${api}/project/${a.project_key}/${resource}`));

  for (const name of ["list_project_issue_types", "jira_get_project_issue_types"]) {
    server.read(name, "Get project issue types for issue creation.", { ...key, ...page }, async (a, c) => {
      type Item = { id: string; name: string; description?: string; subtask?: boolean };
      const result = await c.get<Page<Item> & { issueTypes?: Item[] }>(`${api}/issue/createmeta/${a.project_key}/issuetypes`,
        { startAt: a.start_at, maxResults: a.limit });
      return name.startsWith("jira_") ? result : (result.issueTypes ?? result.values ?? []).map(t => ({ ...t, isSubtask: !!t.subtask }));
    });
  }
  for (const name of ["get_issue_type_fields", "jira_get_create_fields"]) {
    server.read(name, "Get required and optional creation fields, schemas and allowed values.", {
      ...key, issue_type_id: id, ...page,
    }, async (a, c) => {
      const result = await c.get<Page<Field> & { fields?: Field[] }>(`${api}/issue/createmeta/${a.project_key}/issuetypes/${a.issue_type_id}`,
        { startAt: a.start_at, maxResults: a.limit });
      if (name.startsWith("jira_")) return result;
      const allFields = (result.fields ?? result.values ?? []).map(f => ({ ...f, type: f.schema?.type, hasDefault: !!f.hasDefaultValue }));
      return { requiredFields: allFields.filter(f => f.required), allFields };
    });
  }
  server.read("jira_search_fields", "Search visible field names and IDs; closest substring matches first.", {
    keyword: short.optional(), limit, refresh: z.boolean().optional().describe("Fields are always fetched fresh"),
  }, async (a, c) => {
    const fields = await c.get<{ id: string; name: string }[]>(`${api}/field`);
    const term = a.keyword?.toLowerCase() ?? "";
    const rank = (f: typeof fields[number]) => `${f.name} ${f.id}`.toLowerCase().indexOf(term);
    return fields.filter(f => rank(f) >= 0).sort((l, r) => rank(l) - rank(r)).slice(0, a.limit ?? 10);
  });
  server.read("jira_get_field_options", "List custom field options using an explicit or unique global context.", {
    field_id: z.string().regex(/^customfield_\d{1,24}$/), context_id: id.optional(), contains: short.optional(),
    return_limit: z.int().min(1).max(2000).optional(), values_only: z.boolean().optional(),
  }, async (a, c) => {
    const path = `${api}/field/${a.field_id}/context`;
    let context = a.context_id;
    if (!context) {
      const global = (await pages<{ id: string; isGlobalContext: boolean }>(c, path)).filter(v => v.isGlobalContext);
      if (global.length !== 1) fail("Specify a context_id");
      context = id.parse(global[0].id);
    }
    const all = await pages<Option>(c, `${path}/${context}/option`);
    const options = all.filter(o => o.value.toLowerCase().includes(a.contains?.toLowerCase() ?? "")).slice(0, a.return_limit);
    return a.values_only ? options.map(o => o.value) : options;
  });

  const agile = "/rest/agile/1.0";
  server.read("jira_get_agile_boards", "Find Jira Software boards by project, name and type.", {
    board_name: short.optional(), project_key: project.optional(), board_type: z.enum(["scrum", "kanban", "simple"]).optional(), ...page,
  }, (a, c) => c.get(`${agile}/board`, { projectKeyOrId: a.project_key, type: a.board_type, name: a.board_name,
    startAt: a.start_at, maxResults: a.limit }));
  server.read("jira_get_sprints_from_board", "Find sprints on a board by state.", {
    board_id: id, state: z.enum(["active", "future", "closed"]).optional(), ...page,
  }, (a, c) => c.get(`${agile}/board/${a.board_id}/sprint`, { state: a.state, startAt: a.start_at, maxResults: a.limit }));
  const filters = { ...page, fields: text.optional(), expand: short.optional() };
  server.read("jira_get_board_issues", "Search board issues by JQL.", { board_id: id, jql: text, ...filters },
    (a, c) => c.get(`${agile}/board/${a.board_id}/issue`, { jql: a.jql, fields: a.fields, expand: a.expand, startAt: a.start_at, maxResults: a.limit }));
  server.read("jira_get_sprint_issues", "List issues in a sprint.", { sprint_id: id, ...filters },
    (a, c) => c.get(`${agile}/sprint/${a.sprint_id}/issue`, { fields: a.fields, expand: a.expand, startAt: a.start_at, maxResults: a.limit }));
}
