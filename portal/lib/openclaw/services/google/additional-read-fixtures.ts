import type { googleAdditionalReads } from "./additional-reads";

export const googleAdditionalReadFixtures = {
  get_gmail_messages_content_batch: { message_ids: ["1"] },
  get_gmail_threads_content_batch: { thread_ids: ["1"] },
  list_gmail_filters: {}, list_calendar_sharing: {}, list_shared_drives: {},
  get_drive_file_content: { file_id: "1", export_format: "txt" },
  get_drive_file_permissions: { file_id: "1" }, check_drive_file_public_access: { file_name: "sample" },
  list_drive_comments: { file_id: "1" }, get_doc_as_markdown: { document_id: "1" },
  inspect_doc_structure: { document_id: "1" }, debug_table_structure: { document_id: "1" },
  list_sheet_tables: { spreadsheet_id: "1" }, list_contact_groups: {}, get_contact_group: { group_id: "1" },
  get_presentation: { presentation_id: "1" }, render_page_to_image: { presentation_id: "1", page_object_id: "page" },
  get_form: { form_id: "1" }, get_form_response: { form_id: "1", response_id: "2" }, list_form_responses: { form_id: "1" },
  list_spaces: {}, get_messages: { space_id: "room" }, search_messages: { space_id: "room", query: "test" },
  download_chat_attachment: { message_id: "spaces/room/messages/msg" },
  get_task: { task_list_id: "1", task_id: "2" }, get_task_list: { task_list_id: "1" },
  list_tasks: { task_list_id: "1" }, list_task_lists: {},
} satisfies Record<(typeof googleAdditionalReads)[number], Record<string, unknown>>;
