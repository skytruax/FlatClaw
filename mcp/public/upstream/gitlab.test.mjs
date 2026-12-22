import assert from "node:assert/strict";
import test, { before } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { DEFAULT_INHERITED_ENV_VARS, StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/ajv";
import { gitlabArguments, gitlabSchema, scheduleMetadata } from "./gitlab.mjs";

const schemas = new Map();
const validator = new AjvJsonSchemaValidator();

before(async () => {
  const client = new Client({ name: "offline-gitlab", version: "1.0.0" });
  const env = Object.fromEntries(DEFAULT_INHERITED_ENV_VARS.map(key => [key, ""]));
  const args = ["--permission", "--allow-fs-read=./node_modules", "--allow-fs-read=./test/offline.mjs"];
  if (process.platform === "linux") args.push("--allow-fs-read=/proc/sys/fs/binfmt_misc/WSLInterop", "--allow-fs-read=/run/WSL");
  args.push("--import", "./test/offline.mjs", "node_modules/@zereight/mcp-gitlab/build/index.js");
  try {
    await client.connect(new StdioClientTransport({
      command: process.execPath, args, cwd: import.meta.dirname, stderr: "ignore",
      env: { ...env, GITLAB_PERSONAL_ACCESS_TOKEN: "dummy-gitlab", GITLAB_TOOLSETS: "all", GITLAB_DISABLE_VERSION_CHECK: "true" },
    }));
    const { tools } = await client.listTools();
    for (const { name, inputSchema } of tools) schemas.set(name, inputSchema);
  } finally {
    await client.close();
  }
});

function validate(name, args) {
  const schema = gitlabSchema(name, schemas.get(name));
  return validator.getValidator(schema)(args);
}

function dispatch(name, args) {
  const result = validate(name, args);
  assert.ok(result.valid, `${name}: ${result.errorMessage}`);
  return gitlabArguments(name, result.data);
}

test("the previous nine reads retain their project, pagination and filter arguments", () => {
  const project = { project_id: "1234567890123456789" };
  const issue = { ...project, issue_iid: "23" };
  const merge = { ...project, merge_request_iid: "42" };
  const page = { page: 2, per_page: 100 };
  const filters = { ...project, ...page, scope: "all", search: "docs" };
  for (const [name, args] of Object.entries({
    list_projects: { ...page, search: "docs", membership: true }, get_project: project,
    list_issues: { ...filters, state: "opened" }, get_issue: issue, list_issue_discussions: { ...issue, ...page },
    list_merge_requests: { ...filters, state: "merged" }, get_merge_request: merge, get_merge_request_notes: { ...merge, ...page },
    list_commits: { ...project, ...page },
  })) assert.deepEqual(dispatch(name, args), args);
});

test("remote paths round trip through nested closed schemas without rewriting text", () => {
  const project_id = "team%2Fsub-group%2Fproject.name";
  const content = 'file_path: ../example\n{"path":"file:///example", "token":"sample"}';
  const args = { project_id, branch: "feature/docs", commit_message: content };
  const file = { repo_file_path: "docs/new page.md", content };
  const schema = gitlabSchema("push_files", schemas.get("push_files"));
  const item = schema.properties.files.items;
  assert.equal(item.additionalProperties, false);
  assert.deepEqual(item.required, ["repo_file_path"]);
  assert.equal(Object.hasOwn(item.properties, "file_path"), false);
  assert.deepEqual(dispatch("push_files", { ...args, files: [file] }), { ...args, files: [{ file_path: file.repo_file_path, content }] });
  assert.equal(validate("push_files", { ...args, files: [{ ...file, file_path: "other" }] }).valid, false);
  assert.equal(validate("push_files", { ...args, files: [{ ...file, headers: {} }] }).valid, false);
  assert.deepEqual(dispatch("get_file_contents", { project_id, repo_file_path: ".gitlab-ci.yml" }), { project_id, file_path: ".gitlab-ci.yml" });
  assert.deepEqual(dispatch("get_file_contents", { project_id, repo_path: "src/app.ts" }), { project_id, path: "src/app.ts" });
  assert.deepEqual(dispatch("create_group", { name: "Docs", repo_path: "docs" }), { name: "Docs", path: "docs" });
  assert.deepEqual(dispatch("verify_namespace", { repo_path: "team/docs" }), { path: "team/docs" });
});

test("local transfers and arbitrary requests cannot be represented as repository tools", () => {
  for (const name of ["upload_markdown", "download_job_artifacts", "download_attachment", "orbit_query", "execute_graphql", "gitlab_api_request"]) {
    assert.throws(() => gitlabSchema(name, schemas.get(name)), /Unsafe GitLab operation/);
    assert.throws(() => gitlabArguments(name, {}), /Unsafe GitLab operation/);
  }
});

test("credentials, dispatch overrides and arbitrary CI inputs are not exposed or forwarded", () => {
  for (const [name, fields] of [
    ["approve_merge_request", ["approval_password", "jmespath"]], ["update_dependency_proxy_settings", ["identity", "secret"]],
    ["create_pipeline", ["variables", "inputs"]], ["play_pipeline_job", ["job_variables_attributes", "job_inputs"]],
  ]) {
    const schema = gitlabSchema(name, schemas.get(name));
    assert.equal(schema.additionalProperties, false);
    for (const key of fields) {
      assert.ok(Object.hasOwn(schemas.get(name).properties, key));
      assert.ok(!Object.hasOwn(schema.properties, key));
      assert.throws(() => gitlabArguments(name, { [key]: "example" }));
    }
  }
  for (const key of ["headers", "custom_headers", "endpoint", "api_url", "gitlabApiUrl", "local_path", "path", "file_path", "filePath", "command", "shell",
    "token", "private_token", "password", "__proto__", "constructor", "prototype"]) {
    assert.throws(() => gitlabArguments("push_files", { files: [{ [key]: "example" }] }), key);
  }
});

test("GitLab path, ref, label, discussion, namespace and GraphQL identifier forms remain usable", () => {
  const project_id = "team/sub-group/project.name";
  for (const [name, args] of [
    ["list_todos", { project_id: 11, group_id: 2 }], ["list_group_projects", { group_id: "team" }],
    ["get_namespace", { namespace_id: "team%2fsub-group" }], ["get_commit", { project_id, sha: "feature/docs" }],
    ["get_protected_tag", { project_id, tag_name: "release/v*" }], ["get_label", { project_id, label_id: "team::in progress" }],
    ["get_merge_request_discussion", { project_id, merge_request_iid: "42", discussion_id: "abc123".repeat(7) }],
    ["list_issues", { project_id, assignee_id: "none", iteration_id: "any" }],
    ["update_merge_request", { project_id, merge_request_iid: "4", milestone_id: "0", add_blocked_by: ["!3", "other/team!9"] }],
    ["get_group_iteration", { group_id: "team/sub", iteration_id: "gid://gitlab/Iteration/22" }],
    ["list_work_item_note_emoji_reactions", { project_id: "group:123", iid: 4, note_id: "gid://gitlab/Note/5" }],
    ["get_repository_tree", { project_id, pagination: "keyset", page_token: "YWJjZA==" }],
    ["create_release", { project_id, tag_name: "v1.0", assets: { links: [{ name: "Docs", url: "https://example.invalid/docs" }] } }],
  ]) assert.deepEqual(dispatch(name, args), args);
});

test("pipeline schedule reads cannot expose CI variables or unexpected nested fields", () => {
  const row = { id: "3", description: "nightly", cron: "0 0 * * *", active: false, next_run_at: null };
  const raw = JSON.stringify([{ ...row, variables: [{ key: "EXAMPLE", value: "private" }], inputs: { value: "private" }, ref: { value: "private" } }]);
  assert.deepEqual(JSON.parse(scheduleMetadata(raw)), [row]);
  for (const invalid of ["unexpected", "{}", "[null]", "[\"private\"]"]) assert.throws(() => scheduleMetadata(invalid));
});

test("route and path checks reject unsafe values even when they pass the kit's type validation", () => {
  const project_id = "12";
  for (const bad of ["0", "-1", "1".repeat(20), "a/".repeat(22) + "b", "a/" + "b".repeat(256), "a/%252Fetc", "a/b?x", "a/b#x"]) {
    assert.throws(() => gitlabArguments("get_project", { project_id: bad }), bad);
  }
  for (const bad of ["../x", "a/../x", "%2E%2E%2Fx", "a/%252e%252e/x", "/etc/file", "C:\\file", "file:///tmp/a", "https://example.invalid", "a//b", "a\nb"]) {
    assert.throws(() => gitlabArguments("list_group_projects", { group_id: bad }), bad);
    assert.throws(() => gitlabArguments("get_file_blame", { project_id, repo_file_path: bad }), bad);
    assert.throws(() => gitlabArguments("push_files", { files: [{ previous_path: bad }] }), bad);
    assert.throws(() => gitlabArguments("get_branch", { project_id, branch_name: bad }), bad);
  }
  for (const [name, args] of [
    ["get_issue", { project_id, issue_iid: "2%2fnotes" }], ["get_merge_request_note", { project_id, merge_request_iid: "3", note_id: "gid://gitlab/Note/5" }],
    ["get_pipeline", { project_id, pipeline_id: "1?x" }], ["get_snippet", { snippet_id: 1.1 }],
    ["get_wiki_page", { project_id, slug: "a/./b" }], ["get_label", { project_id, label_id: ".." }],
    ["update_work_item", { project_id, iid: 2, children_to_add: [{ project_id: "group/../x", iid: 1 }] }],
    ["get_merge_request_file_diff", { project_id, merge_request_iid: "3", file_paths: ["src/a", "../b"] }],
    ["play_pipeline_jobs", { project_id, job_ids: ["1", "../../2"] }],
    ["update_environment", { project_id, environment_id: "23", external_url: "https://user:pass@example.invalid" }],
    ["create_release", { project_id, tag_name: "v1.0", assets: { links: [{ name: "Docs", url: "https://example.invalid/docs?token=x" }] } }],
  ]) {
    assert.equal(validate(name, args).valid, true, name);
    assert.throws(() => gitlabArguments(name, args), name);
  }
});
