// Only reviewed Cloud reads. Jira's enhanced JQL and bulk changelog endpoints
// are POST queries. No catalog dispatch, uploads, or approval tools here.
export const atlassianAdditionalReads: readonly string[] = [
  "jira_batch_get_changelogs", "jira_get_agile_boards", "jira_get_all_projects",
  "jira_get_board_issues", "jira_get_create_fields", "jira_get_field_options",
  "jira_get_issue", "jira_get_issue_dates", "jira_get_issue_images", "jira_get_issue_watchers",
  "jira_get_link_types", "jira_get_project_components", "jira_get_project_issue_types",
  "jira_get_project_issues", "jira_get_project_versions", "jira_get_sprint_issues",
  "jira_get_sprints_from_board", "jira_get_transitions", "jira_get_user_profile", "jira_get_worklog",
  "jira_search", "jira_search_assignable_users", "jira_search_fields", "jira_search_projects",
  "confluence_get_attachments", "confluence_get_comments", "confluence_get_labels",
  "confluence_get_page", "confluence_get_page_children", "confluence_get_page_diff",
  "confluence_get_page_history", "confluence_get_page_images", "confluence_get_space_page_tree",
  "confluence_search", "confluence_search_user",
];
