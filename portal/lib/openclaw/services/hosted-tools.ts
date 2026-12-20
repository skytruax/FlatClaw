// The provider supplies schemas and availability, not the access classification.
// Unknown operations and upload grants are not exposed to a model.
export const hostedTools = {
  slack: {
    url: "https://mcp.slack.com/mcp",
    read: [
      "slack_get_reactions", "slack_list_channel_members", "slack_list_pins", "slack_list_todos",
      "slack_list_user_channels", "slack_read_canvas", "slack_read_channel", "slack_read_file",
      "slack_read_list", "slack_read_list_comments", "slack_read_thread", "slack_read_user_profile",
      "slack_search_channels", "slack_search_emojis", "slack_search_public", "slack_search_public_and_private", "slack_search_users",
    ],
    write: [
      "slack_add_list_comment", "slack_add_list_record", "slack_add_reaction", "slack_complete_file_upload",
      "slack_create_canvas", "slack_create_conversation", "slack_create_list", "slack_create_todo",
      "slack_pin_message", "slack_schedule_message", "slack_send_message", "slack_send_message_draft",
      "slack_unpin_message", "slack_update_canvas", "slack_update_list", "slack_update_list_comment",
      "slack_update_list_record", "slack_update_todo",
    ],
  },
  fireflies: {
    url: "https://api.fireflies.ai/mcp",
    read: [
      "fireflies_fetch", "fireflies_get_active_meetings", "fireflies_get_analytics", "fireflies_get_channel",
      "fireflies_get_rule_executions", "fireflies_get_soundbites", "fireflies_get_summary", "fireflies_get_transcript",
      "fireflies_get_transcript_parts", "fireflies_get_transcripts", "fireflies_get_user", "fireflies_get_user_contacts",
      "fireflies_get_usergroups", "fireflies_list_channels", "fireflies_search", "fred_session_attachments",
      "fred_session_events", "fred_session_gather", "fred_session_search",
    ],
    write: [
      "fireflies_add_transcript_part", "fireflies_confirm_upload", "fireflies_create_meeting_from_transcript",
      "fireflies_create_soundbite", "fireflies_move_meeting", "fireflies_revoke_meeting_access", "fireflies_share_meeting",
      "fireflies_update_meeting_privacy", "fireflies_update_meeting_title", "fred_session_create", "fred_session_interact",
      "fred_session_nest",
    ],
  },
};

export function hosted(service: string) {
  return service === "slack" || service === "fireflies" ? hostedTools[service] : null;
}
