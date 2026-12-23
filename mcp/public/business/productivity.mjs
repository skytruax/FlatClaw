import { bool, choice, get, int, object, text, write } from "./operations.mjs";

const title = {
  ...text("Single line of plain text", 255), pattern: "^(?!\\s*$)(?!.*://)[^<>\\x00-\\x1f]+$", examples: ["Review milestones"],
};
const utc = {
  ...text("UTC date and time, YYYY-MM-DDTHH:mm:ssZ", 20), examples: ["2030-06-04T14:00:00Z"],
  pattern: "^\\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\\d|3[01])T([01]\\d|2[0-3]):[0-5]\\d:[0-5]\\dZ$",
};
const page = { "skip?": int(0, 1_000_000) };
const pageQuery = ({ skip }) => ({ $top: 25, $skip: skip });
const changes = (fields, example) => ({ ...object(fields), minProperties: 1, examples: [example] });
const changedFields = ({ changes }) => changes;

const todoLists = "/me/todo/lists";
const todoList = `${todoLists}/{listId}`;
const todoTask = `${todoList}/tasks/{taskId}`;
const todoItems = `${todoTask}/checklistItems`;
// A To Do body can contain HTML. Only request structured task fields.
const todoFields = "id,title,status,importance,startDateTime,dueDateTime,completedDateTime,isReminderOn,reminderDateTime,lastModifiedDateTime";
const importance = choice("low", "normal", "high");
const status = choice("notStarted", "inProgress", "completed", "waitingOnOthers", "deferred");
// To Do uses dateTimeTimeZone, while Planner accepts UTC timestamps directly.
const todoTime = value => value && { dateTime: value.slice(0, -1), timeZone: "UTC" };
const todoSchedule = ({ startDateTime, dueDateTime }) => ({
  startDateTime: todoTime(startDateTime), dueDateTime: todoTime(dueDateTime),
});

const plannerPlan = "/planner/plans/{planId}";
const plannerTask = "/planner/tasks/{taskId}";
const plannerDetails = `${plannerTask}/details`;
const plannerId = {
  ...text("Case-sensitive Planner ID", 28), pattern: "^[A-Za-z0-9_+/-]{28}$", examples: ["0123456789abcdefghijklmnopqr"],
};
const priority = { ...int(0, 10), description: "Planner priority: 1 urgent, 3 important, 5 medium, 9 low" };
const plannerDates = { "startDateTime?": utc, "dueDateTime?": utc };
// Task and task-details versions are independent. Allow only a single quoted tag.
const etag = source => ({
  ...text(`Exact @odata.etag from ${source}, including quotes and any W/ prefix`, 256),
  pattern: '^(?:W/)?"[A-Za-z0-9._+/-]+={0,2}"$', examples: ['W/"JzEtVGFzayAgQEBAQEBAQEBAQEBAQEBAWCc="'],
});
const taskEtag = etag("get_planner_task");
const detailsEtag = etag("get_planner_task_details");
const ifMatch = { headers: ({ etag }) => ({ "If-Match": etag }) };
const checklistItemId = {
  ...text("Checklist item GUID from get_planner_task_details", 36), examples: ["11111111-1111-4111-8111-111111111111"],
  pattern: "^[a-fA-F0-9]{8}(-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}$",
};
// Planner keys checklist entries by client-generated GUID; null removes just that entry.
const plannerItem = (id, fields) => ({ checklist: { [id]: { "@odata.type": "microsoft.graph.plannerChecklistItem", ...fields } } });

const notebooks = "/me/onenote/notebooks";
const notebook = `${notebooks}/{notebookId}`;
const groupSections = "/me/onenote/sectionGroups/{sectionGroupId}/sections";
const noteFields = "id,displayName,createdDateTime,lastModifiedDateTime";
const notebookName = {
  ...text("Unique notebook name", 128), pattern: "^(?!\\s*$)[^?*/\\\\:<>|'\"\\x00-\\x1f]+$", examples: ["Project notes"],
};
const sectionName = {
  ...text("Name unique at this level", 50), pattern: "^(?!\\s*$)[^?*/\\\\:<>|&#'\"%~\\x00-\\x1f]+$", examples: ["Planning"],
};

export default [
  get("list_todo_lists", "Find Microsoft To Do lists and their IDs.", `${todoLists}?$select=id,displayName,isShared,wellknownListName`, page, pageQuery),
  get("list_todo_tasks", "Review task titles, progress, dates and reminders in a To Do list.", `${todoList}/tasks?$select=${todoFields}`, page, pageQuery),
  get("get_todo_task", "Inspect one To Do task's status, schedule and recurrence without its body.", `${todoTask}?$select=${todoFields},createdDateTime,recurrence`),
  get("list_todo_checklist_items", "List the steps of a To Do task and their checked states.", todoItems),
  write("create_todo_list", "Create a Microsoft To Do list.", "POST", todoLists, { displayName: title }),
  write("rename_todo_list", "Rename one editable To Do list.", "PATCH", todoList, { displayName: title }),
  write("create_todo_task", "Create a To Do task with optional importance and UTC dates.", "POST", `${todoList}/tasks`,
    { title, "importance?": importance, "startDateTime?": utc, "dueDateTime?": utc },
    args => ({ title: args.title, importance: args.importance, ...todoSchedule(args) })),
  write("update_todo_task", "Change a To Do task's title, importance or status, including completion.", "PATCH", todoTask,
    { changes: changes({ "title?": title, "importance?": importance, "status?": status }, { status: "completed" }) }, changedFields),
  write("schedule_todo_task", "Set the UTC due date and optionally the start of one To Do task.", "PATCH", todoTask,
    { dueDateTime: utc, "startDateTime?": utc }, todoSchedule),
  write("set_todo_reminder", "Set a To Do task reminder in UTC or pass null to turn it off.", "PATCH", todoTask,
    { reminderDateTime: { anyOf: [utc, { type: "null" }] } }, ({ reminderDateTime }) => reminderDateTime === null
      ? { isReminderOn: false } : { isReminderOn: true, reminderDateTime: todoTime(reminderDateTime) }),
  write("delete_todo_task", "Delete one To Do task and its steps.", "DELETE", todoTask, {}, () => undefined),
  write("create_todo_checklist_item", "Add a step to one To Do task.", "POST", todoItems, { displayName: title, "isChecked?": bool }),
  write("update_todo_checklist_item", "Rename, check or uncheck a To Do step.", "PATCH", `${todoItems}/{checklistItemId}`,
    { changes: changes({ "displayName?": title, "isChecked?": bool }, { isChecked: true }) }, changedFields),
  write("delete_todo_checklist_item", "Delete one step without deleting its To Do task.", "DELETE", `${todoItems}/{checklistItemId}`, {}, () => undefined),

  get("list_planner_plans", "Find basic Planner plans shared with the signed-in user.", "/me/planner/plans"),
  get("list_my_planner_tasks", "List Planner tasks assigned to the signed-in user.", "/me/planner/tasks"),
  get("list_planner_buckets", "Find buckets, IDs and current bucket ETags in a Planner plan.", `${plannerPlan}/buckets`),
  get("list_planner_tasks", "List tasks across the buckets of one Planner plan.", `${plannerPlan}/tasks`),
  get("list_planner_bucket_tasks", "Review tasks in just one Planner bucket.", "/planner/buckets/{bucketId}/tasks"),
  get("get_planner_task", "Read a Planner task's progress, priority, dates, bucket and task ETag.", plannerTask),
  get("get_planner_task_details", "Read the description, checklist and separate details ETag of a Planner task.", plannerDetails),
  write("create_planner_bucket", "Add a bucket to an existing Planner plan.", "POST", "/planner/buckets",
    { planId: plannerId, name: title }, ({ planId, name }) => ({ planId, name, orderHint: " !" })),
  write("rename_planner_bucket", "Rename a Planner bucket without moving its tasks.", "PATCH", "/planner/buckets/{bucketId}",
    { etag: etag("list_planner_buckets for this bucket"), name: title }, ({ name }) => ({ name }), ifMatch),
  write("create_planner_task", "Create an unassigned task in a Planner bucket with optional priority and UTC dates.", "POST", "/planner/tasks",
    { planId: plannerId, bucketId: plannerId, title, "priority?": priority, ...plannerDates }),
  write("update_planner_task", "Change a Planner task's title, priority, UTC dates or progress. Set percentComplete to 100 to finish.", "PATCH", plannerTask,
    { etag: taskEtag, changes: changes({ "title?": title, "priority?": priority, ...plannerDates, "percentComplete?": int(0, 100) },
      { percentComplete: 50 }) }, changedFields, ifMatch),
  write("move_planner_task", "Move one Planner task to another bucket in the same plan.", "PATCH", plannerTask,
    { etag: taskEtag, bucketId: plannerId }, ({ bucketId }) => ({ bucketId }), ifMatch),
  write("delete_planner_task", "Delete one Planner task from its plan for everyone.", "DELETE", plannerTask,
    { etag: taskEtag }, () => undefined, ifMatch),
  write("update_planner_task_details", "Replace a Planner task's plain-text description or change its card preview.", "PATCH", plannerDetails,
    { etag: detailsEtag, changes: changes({
      "description?": { ...text("Plain-text description", 4000), pattern: "^(?!\\s*$)(?![\\s\\S]*://)[^<>\\x00]+$", examples: ["Prepare for review"] },
      "previewType?": choice("automatic", "noPreview", "checklist", "description"),
    }, { previewType: "checklist" }) }, changedFields, ifMatch),
  write("add_planner_checklist_item", "Add one unchecked item to a Planner task's checklist.", "PATCH", plannerDetails,
    { etag: detailsEtag, title }, ({ title }) => plannerItem(crypto.randomUUID(), { title, isChecked: false }), ifMatch),
  write("update_planner_checklist_item", "Rename, check or uncheck one Planner checklist item by GUID.", "PATCH", plannerDetails,
    { etag: detailsEtag, checklistItemId, changes: changes({ "title?": title, "isChecked?": bool }, { isChecked: true }) },
    ({ checklistItemId, changes }) => plannerItem(checklistItemId, changes), ifMatch),
  write("remove_planner_checklist_item", "Remove one checklist item from a Planner task by GUID.", "PATCH", plannerDetails,
    { etag: detailsEtag, checklistItemId }, ({ checklistItemId }) => ({ checklist: { [checklistItemId]: null } }), ifMatch),

  get("list_onenote_notebooks", "Find OneNote notebooks and identify the default notebook.", `${notebooks}?$select=${noteFields},isDefault,isShared`, page, pageQuery),
  get("list_onenote_sections", "List top-level sections in a OneNote notebook.", `${notebook}/sections?$select=${noteFields},isDefault`, page, pageQuery),
  get("list_onenote_section_groups", "Find section groups in a OneNote notebook.", `${notebook}/sectionGroups?$select=${noteFields}`, page, pageQuery),
  get("list_onenote_group_sections", "List sections within a OneNote section group.", `${groupSections}?$select=${noteFields},isDefault`, page, pageQuery),
  get("list_onenote_pages", "Browse page IDs, titles and timestamps in a OneNote section without fetching page content.",
    "/me/onenote/sections/{sectionId}/pages?$select=id,title,createdDateTime,lastModifiedDateTime", page, pageQuery),
  write("create_onenote_notebook", "Create a new OneNote notebook.", "POST", notebooks, { displayName: notebookName }),
  write("create_onenote_section", "Create a top-level section in a OneNote notebook.", "POST", `${notebook}/sections`, { displayName: sectionName }),
  write("create_onenote_section_group", "Create a section group in a OneNote notebook.", "POST", `${notebook}/sectionGroups`, { displayName: sectionName }),
  write("create_onenote_group_section", "Create a section inside a OneNote section group.", "POST", groupSections, { displayName: sectionName }),
];
