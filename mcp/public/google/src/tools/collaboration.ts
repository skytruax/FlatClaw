import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { boundedBytes, type GoogleApiClient } from "../google-client.js";
import { handleToolCall } from "../tool-helpers.js";
import { batch, fields, id, name, page, paging, required, timestamp, tools } from "./workspace.js";

const slides = "https://slides.googleapis.com/v1/presentations";
const forms = "https://forms.googleapis.com/v1/forms";
const chat = "https://chat.googleapis.com/v1";
const tasks = "https://tasks.googleapis.com/tasks/v1";
const lists = `${tasks}/users/@me/lists`;
const spaceId = z.string().regex(/^(?:spaces\/)?[\w-]{1,256}$/);
const messageId = z.string().regex(/^spaces\/[\w-]+\/messages\/[\w.-]*[\w-][\w.-]*$/).max(768);
const space = (s: string) => `spaces/${s.replace(/^spaces\//, "")}`;
type ChatMessage = { text?: string; attachment?: { contentName?: string; contentType?: string; attachmentDataRef?: { resourceName?: string } }[] };

export function registerCollaboration(server: McpServer, api: GoogleApiClient) {
  const tool = tools(server);
  tool("create_presentation", "Create a blank Slides presentation.", { title: name }, args =>
    api.request(slides, { method: "POST", json: args }));
  tool("get_presentation", "Read Slides deck, layouts, or a page with native text, shapes, speaker notes, geometry and styles.", {
    presentation_id: id, action: z.enum(["deck", "page", "markup", "layouts"]).optional(), page_id: id.optional(),
  }, ({ presentation_id, action, page_id }) => {
    const url = `${slides}/${presentation_id}`;
    if (action === "page" || action === "markup" || page_id) return api.request(`${url}/pages/${required(page_id, "page_id")}`);
    return api.request(url, { query: { fields: action === "layouts" ? "layouts,masters,pageSize" : undefined } });
  });
  tool("batch_update_presentation", "Apply native Slides requests atomically, optionally bound to a revision; URL-based image imports excluded.", {
    presentation_id: id, required_revision_id: z.string().optional(),
    requests: batch("createSlide createShape createTable createLine createVideo createSheetsChart refreshSheetsChart insertText deleteText replaceAllText updateTextStyle updateParagraphStyle createParagraphBullets deleteParagraphBullets updatePageProperties updateSlideProperties updateShapeProperties updateLineProperties updateImageProperties updateVideoProperties updatePageElementTransform updatePageElementAltText updatePageElementsZOrder updateSlidesPosition duplicateObject deleteObject groupObjects ungroupObjects insertTableRows insertTableColumns deleteTableRow deleteTableColumn updateTableCellProperties updateTableColumnProperties updateTableRowProperties updateTableBorderProperties mergeTableCells unmergeTableCells"),
  }, ({ presentation_id, requests, required_revision_id }) => api.request(`${slides}/${presentation_id}:batchUpdate`, {
    method: "POST", json: { requests, writeControl: required_revision_id ? { requiredRevisionId: required_revision_id } : undefined },
  }));
  server.tool("render_page_to_image", "Render a slide or notes page to an inline PNG.", {
    presentation_id: id, page_object_id: id, size: z.enum(["SMALL", "MEDIUM", "LARGE", "WIDTH2000_PX"]).optional(),
  }, args => handleToolCall(async () => {
    const { contentUrl } = await api.request<{ contentUrl: string }>(`${slides}/${args.presentation_id}/pages/${args.page_object_id}/thumbnail`, {
      query: { "thumbnailProperties.thumbnailSize": args.size ?? "MEDIUM", "thumbnailProperties.mimeType": "PNG" },
    });
    // Only dereference Google's signed response, never an input URL. Do not
    // send the OAuth bearer or disclose the temporary URL to the caller.
    const target = new URL(contentUrl);
    if (!/^https:\/\/[\w.-]+\.googleusercontent\.com$/.test(target.origin) || target.username || target.password) throw new Error("Unexpected image host");
    const response = await fetch(target.href, { method: "GET", headers: {}, redirect: "error", signal: AbortSignal.timeout(15000) });
    if (!response.ok || response.headers.get("content-type")?.split(";")[0] !== "image/png") throw new Error("Expected slide PNG");
    return { content: [{ type: "image", mimeType: "image/png", data: (await boundedBytes(response)).toString("base64") }] };
  }));

  tool("create_form", "Create a blank Google Form; add description and questions via batch_update_form.", {
    title: name, document_title: name.optional(),
  }, a => api.request(forms, { method: "POST", json: { info: { title: a.title, documentTitle: a.document_title } } }));
  tool("get_form", "Read a Google Form and all item definitions.", { form_id: id }, a => api.request(`${forms}/${a.form_id}`));
  tool("list_form_responses", "Read one page of responses with optional timestamp filter.", {
    form_id: id, ...page, filter: z.string().max(256).optional(),
  }, a => api.request(`${forms}/${a.form_id}/responses`, { query: { ...paging(a), filter: a.filter } }));
  tool("get_form_response", "Read a single form submission.", { form_id: id, response_id: id }, a => api.request(`${forms}/${a.form_id}/responses/${a.response_id}`));
  tool("batch_update_form", "Edit form metadata, settings and items with native Forms requests.", {
    form_id: id, requests: batch("createItem updateItem deleteItem moveItem updateFormInfo updateSettings"),
  }, a => api.request(`${forms}/${a.form_id}:batchUpdate`, { method: "POST", json: { requests: a.requests } }));
  tool("set_publish_settings", "Publish or unpublish a form and enable or disable responses.", {
    form_id: id, is_published: z.boolean(), is_accepting_responses: z.boolean().optional(),
  }, a => {
    if (!a.is_published && a.is_accepting_responses) throw new Error("Unpublished forms cannot accept responses");
    const publishState = { isPublished: a.is_published, isAcceptingResponses: a.is_accepting_responses ?? a.is_published };
    return api.request(`${forms}/${a.form_id}:setPublishSettings`, { method: "POST", json: { publishSettings: { publishState }, updateMask: "publishState" } });
  });

  tool("list_spaces", "List joined Google Chat spaces or members of a specific space.", {
    space_id: spaceId.optional(), space_type: z.enum(["SPACE", "GROUP_CHAT", "DIRECT_MESSAGE"]).optional(), ...page,
  }, a => api.request(a.space_id ? `${chat}/${space(a.space_id)}/members` : `${chat}/spaces`, {
    query: { ...paging(a), filter: !a.space_id && a.space_type ? `spaceType = "${a.space_type}"` : undefined },
  }));
  tool("get_messages", "Read Chat messages in a joined space with optional createTime or thread filter.", {
    space_id: spaceId, ...page, message_filter: z.string().max(1024).optional(), order_by: z.enum(["createTime ASC", "createTime DESC"]).optional(),
  }, a => api.request(`${chat}/${space(a.space_id)}/messages`, { query: { ...paging(a), filter: a.message_filter, orderBy: a.order_by } }));
  tool("search_messages", "Search the newest bounded page per Chat space; returns continuation tokens for incomplete results.", {
    query: name.optional(), space_id: spaceId.optional(), time_filter: z.string().max(1024).optional(), ...page,
    max_spaces: z.int().min(1).max(20).optional(),
  }, async a => {
    if (!a.query && !a.time_filter) throw new Error("Specify query or time_filter");
    const rooms = a.space_id ? { spaces: [{ name: space(a.space_id) }], nextPageToken: undefined }
      : await api.request<{ spaces?: { name: string }[]; nextPageToken?: string }>(`${chat}/spaces`, { query: { pageSize: a.max_spaces ?? 10, pageToken: a.page_token } });
    const results = [];
    for (const room of rooms.spaces ?? []) {
      const roomName = space(spaceId.parse(room.name));
      const data = await api.request<{ messages?: ChatMessage[]; nextPageToken?: string }>(`${chat}/${roomName}/messages`, {
        query: { pageSize: a.page_size ?? 50, filter: a.time_filter, orderBy: "createTime DESC", pageToken: a.space_id ? a.page_token : undefined },
      });
      const messages = (data.messages ?? []).filter(m => !a.query || m.text?.toLowerCase().includes(a.query.toLowerCase()));
      results.push({ space: roomName, messages, nextPageToken: data.nextPageToken });
    }
    return { results, nextPageToken: rooms.nextPageToken };
  });
  tool("download_chat_attachment", "Read a Chat media attachment inline as base64 (Drive links use get_drive_file_content).", {
    message_id: messageId, attachment_index: z.int().nonnegative().optional(),
  }, async a => {
    const message = await api.request<ChatMessage>(`${chat}/${a.message_id}`);
    const attachment = message.attachment?.[a.attachment_index ?? 0];
    const media = attachment?.attachmentDataRef?.resourceName;
    if (!media || !/^[\w+=/-]+$/.test(media)) throw new Error("No downloadable Chat media at this index");
    const data = await api.request<Buffer>(`${chat}/media/${media}`, { query: { alt: "media" }, binary: true });
    return { filename: attachment.contentName, mimeType: attachment.contentType, base64: data.toString("base64") };
  });
  tool("send_message", "Send Chat text, reply to an existing thread, or edit the connected user's message.", {
    space_id: spaceId, message_text: z.string().min(1).max(32000), message_name: messageId.optional(),
    thread_name: z.string().regex(/^spaces\/[\w-]+\/threads\/[\w-]+$/).optional(),
  }, a => {
    const room = space(a.space_id);
    if ((a.message_name && a.thread_name) || [a.message_name, a.thread_name].some(n => n && !n.startsWith(`${room}/`))) throw new Error("Target must belong to the selected space");
    if (a.message_name) return api.request(`${chat}/${a.message_name}`, { method: "PATCH", query: { updateMask: "text" }, json: { text: a.message_text } });
    return api.request(`${chat}/${room}/messages`, { method: "POST", query: { messageReplyOption: a.thread_name ? "REPLY_MESSAGE_OR_FAIL" : undefined },
      json: { text: a.message_text, thread: a.thread_name ? { name: a.thread_name } : undefined } });
  });
  tool("create_reaction", "React to a Chat message as the connected user.", {
    message_id: messageId, emoji_unicode: z.string().min(1).max(32),
  }, a => api.request(`${chat}/${a.message_id}/reactions`, { method: "POST", json: { emoji: { unicode: a.emoji_unicode } } }));

  tool("list_task_lists", "List the connected user's task lists.", page, a => api.request(lists, { query: { maxResults: a.page_size, pageToken: a.page_token } }));
  tool("get_task_list", "Read a task list.", { task_list_id: id }, a => api.request(`${lists}/${a.task_list_id}`));
  tool("manage_task_list", "Create, rename or delete a task list, or clear its completed tasks.", {
    action: z.enum(["create", "update", "delete", "clear_completed"]), task_list_id: id.optional(), title: name.optional(),
  }, a => {
    if (a.action === "create") return api.request(lists, { method: "POST", json: { title: required(a.title, "title") } });
    const list = required(a.task_list_id, "task_list_id");
    if (a.action === "clear_completed") return api.request(`${tasks}/lists/${list}/clear`, { method: "POST" });
    if (a.action === "delete") return api.request(`${lists}/${list}`, { method: "DELETE" });
    return api.request(`${lists}/${list}`, { method: "PATCH", json: { title: required(a.title, "title") } });
  });
  tool("list_tasks", "List a page of tasks with optional date and status filters.", {
    task_list_id: id, page_token: page.page_token, max_results: z.int().min(1).max(100).optional(),
    show_completed: z.boolean().optional(), show_hidden: z.boolean().optional(), show_deleted: z.boolean().optional(), show_assigned: z.boolean().optional(),
    completed_min: timestamp.optional(), completed_max: timestamp.optional(), updated_min: timestamp.optional(), due_min: timestamp.optional(), due_max: timestamp.optional(),
  }, a => api.request(`${tasks}/lists/${a.task_list_id}/tasks`, { query: {
    pageToken: a.page_token, maxResults: a.max_results, showCompleted: a.show_completed, showHidden: a.show_hidden, showDeleted: a.show_deleted,
    showAssigned: a.show_assigned, completedMin: a.completed_min, completedMax: a.completed_max, updatedMin: a.updated_min, dueMin: a.due_min, dueMax: a.due_max,
  } }));
  tool("get_task", "Read a task by list and task IDs.", { task_list_id: id, task_id: id }, a => api.request(`${tasks}/lists/${a.task_list_id}/tasks/${a.task_id}`));
  tool("manage_task", "Create, update, complete, delete or move a task within or across lists; due stores the date only.", {
    action: z.enum(["create", "update", "delete", "move"]), task_list_id: id, task_id: id.optional(), title: name.optional(), notes: z.string().max(8192).optional(),
    status: z.enum(["needsAction", "completed"]).optional(), due: timestamp.nullable().optional(), parent: id.optional(), previous: id.optional(), destination_task_list: id.optional(),
  }, a => {
    const url = `${tasks}/lists/${a.task_list_id}/tasks`;
    const json = { title: a.title, notes: a.notes, status: a.status, due: a.due };
    const query = { parent: a.parent, previous: a.previous };
    if (a.action === "create") {
      required(a.title, "title");
      return api.request(url, { method: "POST", query, json });
    }
    const target = `${url}/${required(a.task_id, "task_id")}`;
    if (a.action === "delete") return api.request(target, { method: "DELETE" });
    if (a.action === "move") return api.request(`${target}/move`, { method: "POST", query: { ...query, destinationTasklist: a.destination_task_list } });
    fields(json);
    return api.request(target, { method: "PATCH", json });
  });
}
