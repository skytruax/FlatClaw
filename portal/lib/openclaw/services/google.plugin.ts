import { googleGrantComplete, googleTokenPost, GoogleOAuthError } from "@/lib/credentials/google-oauth";
import {
  registerManagedMcpService,
  type ManagedCredentialStatus,
  type OauthTokenBundle,
} from "../managed-mcp";
import {
  readServiceOauthStatus,
  deleteServiceOauthToken,
} from "@/lib/credentials/oauth";
import { executeGoogleApproval } from "./google/execute";
import { googleAdditionalReads } from "./google/additional-reads";

// The shipped REST tools, not the user's other Google grants. gmail.modify
// covers reading, sending, drafts and labels but not permanent deletion.
const GOOGLE_SCOPES = [
  "openid",
  "https://www.googleapis.com/auth/userinfo.email",
  "https://www.googleapis.com/auth/gmail.modify",
  "https://www.googleapis.com/auth/gmail.settings.basic",
  "https://www.googleapis.com/auth/calendar",
  "https://www.googleapis.com/auth/drive",
  "https://www.googleapis.com/auth/spreadsheets",
  "https://www.googleapis.com/auth/documents",
  "https://www.googleapis.com/auth/presentations",
  "https://www.googleapis.com/auth/forms.body",
  "https://www.googleapis.com/auth/forms.responses.readonly",
  "https://www.googleapis.com/auth/tasks",
  "https://www.googleapis.com/auth/chat.spaces.readonly",
  "https://www.googleapis.com/auth/chat.memberships.readonly",
  "https://www.googleapis.com/auth/chat.messages",
  "https://www.googleapis.com/auth/contacts",
  "https://www.googleapis.com/auth/contacts.other.readonly",
  "https://www.googleapis.com/auth/directory.readonly",
];

const toolGroups = [
    {
      id: "gmail",
      label: "Gmail",
      description: "Search, read, send, drafts, labels, threads, attachments.",
      tools: [
        "gmail_search", "gmail_get", "gmail_get_thread", "gmail_list_labels",
        "gmail_send", "gmail_create_draft", "gmail_list_drafts", "gmail_send_draft",
        "gmail_delete_draft", "gmail_modify", "gmail_batch_modify",
        "gmail_create_label", "gmail_trash", "gmail_untrash", "gmail_get_attachment",
        "get_gmail_messages_content_batch", "get_gmail_threads_content_batch", "list_gmail_filters",
        "manage_gmail_filter", "manage_gmail_label", "gmail_update_draft", "gmail_modify_thread",
      ],
    },
    {
      id: "calendar",
      label: "Calendar",
      description: "Events, invitations, free/busy.",
      tools: [
        "calendar_list_calendars", "calendar_events", "calendar_get_event",
        "calendar_create_event", "calendar_update_event", "calendar_delete_event",
        "calendar_respond", "calendar_freebusy",
        "list_calendar_sharing", "manage_calendar", "calendar_move_event", "manage_focus_time", "manage_out_of_office",
      ],
    },
    {
      id: "drive",
      label: "Drive",
      description: "List, search, read, upload, organize, share files.",
      tools: [
        "drive_ls", "drive_search", "drive_get", "drive_download", "drive_upload",
        "drive_copy", "drive_move", "drive_rename", "drive_mkdir", "drive_trash",
        "drive_delete", "drive_share", "drive_unshare",
        "list_shared_drives", "get_drive_file_content", "get_drive_file_permissions", "check_drive_file_public_access",
        "create_drive_file", "update_drive_file", "manage_drive_access", "set_drive_file_permissions",
        "list_drive_comments", "manage_drive_comment",
      ],
    },
    {
      id: "docs",
      label: "Docs",
      description: "Create, read, edit Google Docs.",
      tools: [
        "docs_create", "docs_get", "docs_get_raw", "docs_append",
        "docs_replace_all", "docs_batch_update",
        "get_doc_as_markdown", "inspect_doc_structure", "debug_table_structure", "modify_doc_text",
        "manage_doc_tab", "update_paragraph_style", "insert_doc_elements", "insert_doc_image",
        "create_table_with_data", "update_doc_headers_footers", "import_to_google_doc", "export_doc_to_pdf",
      ],
    },
    {
      id: "sheets",
      label: "Sheets",
      description: "Create, read, update spreadsheets.",
      tools: [
        "sheets_create", "sheets_read", "sheets_update", "sheets_append",
        "sheets_clear", "sheets_add_tab", "sheets_batch_update", "sheets_get_metadata",
        "list_sheet_tables", "append_table_rows", "format_sheet_range", "manage_conditional_formatting",
        "manage_named_range", "manage_sheet_tab", "resize_sheet_dimensions", "move_sheet_rows", "import_to_google_sheets",
      ],
    },
    {
      id: "contacts",
      label: "Contacts",
      description: "List, search, manage contacts + directory.",
      tools: [
        "contacts_list", "contacts_search", "contacts_get", "contacts_create",
        "contacts_update", "contacts_delete", "contacts_me", "contacts_list_directory",
        "list_contact_groups", "get_contact_group", "manage_contact_group", "manage_contacts_batch", "contacts_photo",
      ],
    },
    { id: "slides", label: "Slides", description: "Read, render, import and edit presentations.",
      tools: ["get_presentation", "render_page_to_image", "create_presentation", "batch_update_presentation", "import_to_google_slides"] },
    { id: "forms", label: "Forms", description: "Forms, publishing and responses.",
      tools: ["get_form", "list_form_responses", "get_form_response", "create_form", "batch_update_form", "set_publish_settings"] },
    { id: "chat", label: "Chat", description: "Spaces, members, messages, reactions and attachments.",
      tools: ["list_spaces", "get_messages", "search_messages", "download_chat_attachment", "send_message", "create_reaction"] },
    { id: "tasks", label: "Tasks", description: "Read and manage tasks and task lists.",
      tools: ["list_task_lists", "get_task_list", "list_tasks", "get_task", "manage_task_list", "manage_task"] },
];

const reads = new Set<string>([
  ...googleAdditionalReads,
  "gmail_search", "gmail_get", "gmail_get_thread", "gmail_list_labels", "gmail_list_drafts", "gmail_get_attachment",
  "calendar_list_calendars", "calendar_events", "calendar_get_event", "calendar_freebusy", "drive_ls", "drive_search", "drive_get",
  "docs_get", "docs_get_raw", "sheets_read", "sheets_get_metadata", "contacts_list", "contacts_search", "contacts_get", "contacts_me", "contacts_list_directory",
]);
const denied = ["drive_upload", "drive_download"];

registerManagedMcpService({
  service: "google",
  label: "Google Workspace",
  emoji: "🅖",
  prefix: "google-",
  capabilityScope: "google.token",
  entryEnvVar: "FLATCLAW_GOOGLE_MCP_ENTRY",
  flatcodeDeniedTools: denied,
  flatcodeDeniedArguments: ["user_google_email", "from_email", "from_name", "send_as", "local_path", "out_path", "file_url", "fileUrl", "return_upload_url"],
  description: "Connect Gmail (including filters), Calendar, Drive, Docs, Sheets, Slides, Forms, Chat, Tasks and Contacts, plus read-only directory search. Administrators must enable these APIs and permit access. Reconnect in your browser to grant new permissions.",
  toolGroups,
  buildExtraEnv: () => {
    const toolset = process.env.FLATCLAW_GOOGLE_MCP_TOOLSET ?? "full";
    const mode = process.env.FLATCLAW_GOOGLE_MCP_MODE ?? "verbose";
    const writes = toolGroups.flatMap(group => group.tools).filter(name => !reads.has(name) && !denied.includes(name));
    return {
      GOOGLE_MCP_TOOLSET: toolset,
      GOOGLE_MCP_MODE: mode,
      GOOGLE_APPROVAL_TOOLS: writes.join(","),
      GOOGLE_MCP_MANAGED: "true",
      ...(process.env.FLATCLAW_GOOGLE_WORKSPACE_PYTHON && {
        GOOGLE_WORKSPACE_PYTHON: process.env.FLATCLAW_GOOGLE_WORKSPACE_PYTHON,
      }),
    };
  },
  // On approve, replay the composed REST call with a fresh access token for
  // the requesting user (guarded to googleapis.com hosts).
  executeApproval: (input) => executeGoogleApproval(input),
  auth: {
    kind: "oauth",
    provider: "google",
    providerLabel: "Google",
    scopes: GOOGLE_SCOPES,
    authorizationUrl: "https://accounts.google.com/o/oauth2/v2/auth",
    authorizationParams: {
      access_type: "offline",
      prompt: "select_account consent",
    },
    async exchangeCode(code, clientId, clientSecret, redirectUri, codeVerifier): Promise<OauthTokenBundle> {
      if (!/^[\x21-\x7e]{1,4096}$/.test(code) || !codeVerifier || !/^[A-Za-z0-9._~-]{43,128}$/.test(codeVerifier)) {
        throw new GoogleOAuthError("expired");
      }
      return googleTokenPost({
        grant_type: "authorization_code",
        code,
        code_verifier: codeVerifier,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
      }, GOOGLE_SCOPES);
    },
    async refreshAccessToken(refreshToken, clientId, clientSecret): Promise<OauthTokenBundle> {
      return googleTokenPost({
        grant_type: "refresh_token",
        refresh_token: refreshToken,
        client_id: clientId,
        client_secret: clientSecret,
      }, GOOGLE_SCOPES);
    },
  },
  async readStatus(userId: string): Promise<ManagedCredentialStatus> {
    const s = await readServiceOauthStatus(userId, "google");
    const complete = googleGrantComplete(s.scope, GOOGLE_SCOPES);
    return {
      connected: s.connected,
      identity: s.identity,
      // The time of consent identifies this connection. A token refresh must not look like a new one.
      updatedAt: s.grantedAt ? s.grantedAt.getTime() : null,
      lastUsedAt: null,
      meta: {
        scope: complete ? GOOGLE_SCOPES.join(" ") : null,
        reconnectRequired: s.connected && (!s.identity || !complete),
        expiresAt: s.expiresAt ? s.expiresAt.toISOString() : null,
      },
    };
  },
  async deleteCredential(userId: string): Promise<void> {
    await deleteServiceOauthToken(userId, "google");
  },
});
