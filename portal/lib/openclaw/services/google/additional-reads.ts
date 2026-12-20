// Exact permission boundary for the full Workspace toolset. Never infer this
// from a prefix or from user-controlled arguments such as an action selector.
export const googleAdditionalReads = [
  "get_gmail_messages_content_batch", "get_gmail_threads_content_batch", "list_gmail_filters",
  "list_calendar_sharing", "list_shared_drives", "get_drive_file_content",
  "get_drive_file_permissions", "check_drive_file_public_access", "list_drive_comments",
  "get_doc_as_markdown", "inspect_doc_structure", "debug_table_structure",
  "list_sheet_tables", "list_contact_groups", "get_contact_group",
  "get_presentation", "render_page_to_image", "get_form", "get_form_response", "list_form_responses",
  "list_spaces", "get_messages", "search_messages", "download_chat_attachment",
  "get_task", "get_task_list", "list_tasks", "list_task_lists",
] as const;
