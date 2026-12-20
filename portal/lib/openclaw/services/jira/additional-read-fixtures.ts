const issue = { issue_key: "TEST-1" }, project = { project_key: "TEST" };
const search = { jql: "project = TEST" }, page = { page_id: "1" };

export const atlassianAdditionalReadFixtures = {
  jira_batch_get_changelogs: { issue_ids_or_keys: "TEST-1" },
  jira_get_agile_boards: {}, jira_get_all_projects: {},
  jira_get_board_issues: { board_id: "1", ...search },
  jira_get_create_fields: { ...project, issue_type_id: "1" },
  jira_get_field_options: { field_id: "customfield_1", context_id: "1" },
  jira_get_issue: issue, jira_get_issue_dates: issue, jira_get_issue_images: issue,
  jira_get_issue_watchers: issue, jira_get_link_types: {}, jira_get_project_components: project,
  jira_get_project_issue_types: project, jira_get_project_issues: project, jira_get_project_versions: project,
  jira_get_sprint_issues: { sprint_id: "1" }, jira_get_sprints_from_board: { board_id: "1" },
  jira_get_transitions: issue, jira_get_user_profile: { user_identifier: "me" }, jira_get_worklog: issue,
  jira_search: search, jira_search_assignable_users: { ...issue, query: "test" },
  jira_search_fields: {}, jira_search_projects: { query: "test" },
  confluence_get_attachments: { content_id: "1" }, confluence_get_comments: page,
  confluence_get_labels: page, confluence_get_page: page, confluence_get_page_children: { parent_id: "1" },
  confluence_get_page_diff: { ...page, from_version: 1, to_version: 2 },
  confluence_get_page_history: { ...page, version: 1 }, confluence_get_page_images: { content_id: "1" },
  confluence_get_space_page_tree: { space_key: "TEST" }, confluence_search: { query: "test" },
  confluence_search_user: { query: "test" },
};
