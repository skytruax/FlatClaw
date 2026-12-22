// Only these tools use path/file_path for GitLab resources. In particular,
// upload_markdown's file_path belongs to the server's filesystem instead.
const remotePaths = new Set([
  "create_group", "verify_namespace", "update_project", "get_repository_tree", "list_commits", "list_job_artifacts",
  "search_code", "search_project_code", "search_group_code", "get_file_contents", "get_file_blame", "create_or_update_file",
  "update_file_patch", "push_files", "create_snippet", "update_snippet",
]);
const paths = new Map([["path", "repo_path"], ["file_path", "repo_file_path"]]);
const upstreamPaths = new Map(Array.from(paths, ([key, alias]) => [alias, key]));

// Schedules can include unmasked CI variables. Return only display fields,
// never the original text if a provider changes its response format.
export function scheduleMetadata(text) {
  const schedules = JSON.parse(text);
  if (!Array.isArray(schedules)) throw new Error("Unexpected GitLab schedules");
  const fields = ["id", "description", "ref", "cron", "cron_timezone", "next_run_at", "active", "created_at", "updated_at"];
  return JSON.stringify(schedules.map(row => {
    if (!row || typeof row !== "object" || Array.isArray(row)) throw new Error("Unexpected GitLab schedule");
    return Object.fromEntries(fields.filter(key => Object.hasOwn(row, key) &&
      (row[key] === null || ["string", "number", "boolean"].includes(typeof row[key]))).map(key => [key, row[key]]));
  }));
}

// Removing individual fields can't make a generic query or a tool with an
// implicit local download destination safe.
function checkTool(name) {
  if (["gitlab_api_request", "execute_graphql", "orbit_query", "upload_markdown", "download_attachment", "download_job_artifacts"].includes(name)) {
    throw new Error("Unsafe GitLab operation");
  }
}

function forbidden(name, key) {
  if (key === "page_token" && name === "get_repository_tree") return false;
  if (key === "url" && name === "create_release" || key === "external_url" && name === "update_environment" ||
      key === "target_url" && name === "create_commit_status") return false;
  if (paths.has(key)) return false;
  const normalized = key.toLowerCase().replaceAll(/[_-]/g, "");
  return /token|password|secret|credential|authorization|apikey|header|shell|command|localpath|localfile|url$/.test(normalized) ||
    /^(proto|prototype|constructor|jmespath|cwd|path|filepath|contentfile|cmd|env|identity|proxy|host|endpoint|method)$/.test(normalized) ||
    ["variables", "jobvariablesattributes", "inputs", "jobinputs"].includes(normalized);
}

export function gitlabSchema(name, inputSchema) {
  checkTool(name);
  const schema = structuredClone(inputSchema);
  function sanitize(node) {
    if (node.type === "object" || node.properties) {
      node.additionalProperties = false;
      const properties = {};
      for (const [key, field] of Object.entries(node.properties ?? {})) {
        if (forbidden(name, key)) continue;
        if (upstreamPaths.has(key) || (paths.has(key) && !remotePaths.has(name))) {
          throw new Error("Unexpected GitLab path field");
        }
        sanitize(field);
        if (name === "get_file_contents" && paths.has(key)) {
          field.description = key === "path" ? "Alias of repo_file_path" : "Relative file path in the repository. Takes precedence over repo_path.";
        }
        properties[paths.get(key) ?? key] = field;
      }
      node.properties = properties;
      if (node.required) {
        node.required = node.required.map(key => paths.get(key) ?? key);
        if (node.required.some(key => !Object.hasOwn(properties, key))) throw new Error("Unsafe required GitLab field");
      }
    }
    if (node.items) sanitize(node.items);
    for (const key of ["anyOf", "oneOf", "allOf"]) node[key]?.forEach(sanitize);
  }
  sanitize(schema);
  return schema;
}

const numeric = value => typeof value === "number" ? Number.isSafeInteger(value) && value > 0 :
  typeof value === "string" && /^[1-9][0-9]{0,18}$/.test(value);
const slug = part => /^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,254}$/.test(part) && !part.includes("..") && !part.endsWith(".");

function namespace(value, allowGroup) {
  if (typeof value !== "string" || value.length > 1024 || /^\d+$/.test(value)) return false;
  // GitLab accepts either group/project or group%2Fproject. No other
  // escapes (notably nested escaping) are needed in a namespace.
  const parts = value.split(/\/|%2f/i);
  return (allowGroup || parts.length > 1) && parts.length <= 21 && parts.every(slug);
}

function project(name, value) {
  const workItem = name.includes("work_item") || name === "list_custom_field_definitions";
  if (workItem && typeof value === "string") {
    const prefix = /^(group|project):/i.exec(value);
    if (prefix) {
      const id = value.slice(prefix[0].length);
      return numeric(id) || namespace(id, prefix[1].toLowerCase() === "group");
    }
  }
  return numeric(value) || namespace(value, workItem);
}

function mergeRequestRef(value) {
  if (typeof value !== "string" || value.length > 1100) return false;
  if (/^!?[1-9]\d{0,18}$/.test(value)) return true;
  const match = /^(.*)![1-9]\d{0,18}$/.exec(value) ?? /^https:\/\/gitlab\.com\/(.+)\/-\/merge_requests\/[1-9]\d{0,18}$/.exec(value);
  return !!match && namespace(match[1], false);
}

function relativePath(value, label = false) {
  if (typeof value !== "string" || !value || value.length > 4096) return false;
  // The kit decodes path segments before encoding them for the request.
  // Inspect once, then refuse anything that could decode a second time.
  const path = decodeURIComponent(value);
  if (path.includes(":") && (!label || /^(?:file:|[a-z][a-z0-9+.-]*:\/)/i.test(path))) return false;
  return path === path.trim() && !/^~|[\\%?\p{Cc}\p{Cs}]/u.test(path) &&
    path.split("/").every(part => part && part !== "." && part !== "..");
}

function identifier(name, key, value) {
  if (numeric(value)) return true;
  if (["assignee_id", "reviewer_id", "iteration_id"].includes(key) && name.startsWith("list_") && /^(none|any)$/i.test(value)) return true;
  if (["update_issue", "update_merge_request"].includes(name) && ["milestone_id", "assignee_ids", "reviewer_ids"].includes(key)) {
    if (value === 0 || value === "0") return true;
  }
  if (typeof value !== "string") return false;
  if (key === "label_id") return value.length <= 255 && relativePath(value, true);
  if (key === "discussion_id" || key === "in_reply_to_discussion_id") {
    return /^[a-zA-Z0-9_-]{1,128}$/.test(value) ||
      (name === "create_work_item_note" && /^gid:\/\/gitlab\/Discussion\/[a-zA-Z0-9_-]{1,128}$/.test(value));
  }
  // Only GraphQL arguments can carry a global ID. Never allow a GID in
  // place of a REST route segment such as an issue IID or a note ID.
  const gid = /^gid:\/\/gitlab\/([a-zA-Z][a-zA-Z0-9:]{0,79})\/[1-9]\d{0,18}$/.exec(value)?.[1];
  if (!gid) return false;
  switch (key) {
    case "id": return (name === "get_ci_catalog_resource" && gid === "Ci::Catalog::Resource") ||
      (name === "list_group_iteration_cadences" && gid === "Iterations::Cadence");
    case "group_ids": return gid === "Group";
    case "note_id": return name.includes("work_item") && gid === "Note";
    case "milestone_id": return name.includes("work_item") && gid === "Milestone";
    case "iteration_id": return gid === "Iteration";
    case "iteration_cadence_id":
    case "iterations_cadence_id": return gid === "Iterations::Cadence";
    case "custom_field_id": return gid === "IssuablesCustomField";
    case "selected_option_ids": return gid === "IssuablesCustomFieldSelectOption";
    case "vulnerability_id": return gid === "Vulnerability";
    default: return false;
  }
}

function safe(name, key, value) {
  if (key === "project_id" || key === "target_project_id" || key === "parent_project_id") return project(name, value);
  if (key === "group_id" || key === "namespace_id" || key === "namespace") return numeric(value) || namespace(value, true);
  if (key === "full_path") return namespace(value, false);
  if (key === "blocked_by" || key === "add_blocked_by") return mergeRequestRef(value);
  if (key === "commit_id" || key === "last_commit_id" || key.endsWith("_sha")) return /^[a-fA-F0-9]{4,64}$/.test(value);
  if (/(^|_)i?ids?$/.test(key) || key === "skip_users") return identifier(name, key, value);
  if (key === "key") return /^[a-zA-Z0-9_]{1,255}$/.test(value);
  if (key === "noteable_type") return value === "issue" || value === "merge_request";
  if (key === "page_token") return /^[a-zA-Z0-9._+/=-]{1,2048}$/.test(value);
  if (key === "page") return Number.isInteger(value) && value > 0 && value <= 10000;
  if (["per_page", "page_size", "first"].includes(key)) return Number.isInteger(value) && value > 0 && value <= 100;
  if (key === "path" && name === "verify_namespace") return namespace(value, true);
  if (key === "path" && ["create_group", "update_project"].includes(name)) return slug(value);
  if ((key === "new_path" || key === "old_path") && value === null) return true;
  if (key === "direct_asset_path") return relativePath(value.replace(/^\//, ""));
  if (key === "path" || key.endsWith("_path") || ["file_paths", "file_name", "filename", "slug"].includes(key)) return relativePath(value);
  if (["branch", "branch_name", "default_branch", "source_branch", "target_branch", "tag_name", "sha", "ref", "ref_name",
    "content_ref", "dry_run_ref", "from", "to"].includes(key) || (key === "name" && ["protect_branch", "protect_tag"].includes(name))) {
    return relativePath(value) && !value.includes("..");
  }
  // Release links, commit statuses and environment links are metadata, not
  // request destinations. Don't let them carry URL credentials or file URIs.
  if (["url", "external_url", "target_url"].includes(key)) {
    if (key === "external_url" && value === null) return true;
    if (!/^https:\/\//i.test(value) || /[\s\\\p{Cc}]/u.test(value) || !URL.canParse(value)) return false;
    const url = new URL(value);
    return !url.username && !url.password && ![...url.searchParams.keys()].some(field => forbidden(name, field));
  }
  return true;
}

// Called only after validation against the closed, aliased schema. Traverse
// JSON values, not string contents (e.g. diffs, issue bodies or file data).
export function gitlabArguments(name, args) {
  checkTool(name);
  function visit(key, value) {
    if (Array.isArray(value)) return value.map(item => visit(key, item));
    if (!safe(name, key, value)) throw new Error("Invalid GitLab argument");
    if (!value || typeof value !== "object") return value;
    return Object.fromEntries(Object.entries(value).map(([field, item]) => {
      if (forbidden(name, field) || paths.has(field) || (upstreamPaths.has(field) && !remotePaths.has(name))) {
        throw new Error("Unsafe GitLab field");
      }
      const upstream = upstreamPaths.get(field) ?? field;
      return [upstream, visit(upstream, item)];
    }));
  }
  return visit("", args);
}
