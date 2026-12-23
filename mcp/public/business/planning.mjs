import { bearer, bool, choice, get, int, service, text, write } from "./operations.mjs";
import { problemError, problems } from "../problems.mjs";

const category = "Project management";
const userAgent = "FlatClaw (https://flatclaw.org)";
const numericId = { type: "string", maxLength: 16, pattern: "^[1-9][0-9]{0,15}$" };
const page = int(1, 100000);
const limit = int(1, 100);
const date = { ...text("Calendar date (YYYY-MM-DD)", 10), format: "date", pattern: "^\\d{4}-\\d{2}-\\d{2}$", examples: ["2026-06-15"] };
const name = { ...text("Plain-text name", 200), pattern: "^(?!\\s*$)(?!.*://)[^<>\\x00-\\x1f\\x7f]+$" };
const notes = { ...text("Plain text without links or markup", 1500), pattern: "^(?!\\s*$)(?![\\s\\S]*://)[^<>\\x00-\\x08\\x0b\\x0c\\x0e-\\x1f\\x7f]+$" };

function dateRange(op, start = "from", end = "to") {
  return { ...op, validate(args) {
    if (args[start] > args[end]) throw problemError(problems.arguments);
  } };
}

// Only the authorization probe is account-independent. Tool IDs come from the
// project's dock; use the flat routes rather than URLs returned by Basecamp.
const accountId = { ...numericId, description: "Account number after app.basecamp.com/ in the project URL" };
const basecampPage = { accountId, "page?": page };
const basecampStatus = { ...basecampPage, "status?": choice("active", "archived", "trashed") };
const todo = { accountId, todoId: numericId };
const todoLists = "/{accountId}/todosets/{todoSetId}/todolists.json";
const todoGroups = "/{accountId}/todolists/{todoListId}/groups.json";
const todos = "/{accountId}/todolists/{todoListId}/todos.json";
const completion = "/{accountId}/todos/{todoId}/completion.json";
const scheduleEntries = "/{accountId}/schedules/{scheduleId}/entries.json";
const json = { headers: { "Content-Type": "application/json" } };

const basecamp = service({
  id: "basecamp", name: "Basecamp", category, base: "https://3.basecampapi.com",
  url: "https://launchpad.37signals.com/integrations", verify: "/authorization.json",
  headers: { ...bearer, "User-Agent": userAgent },
  help: "Enter a Basecamp OAuth 2 bearer access token, not a client secret or refresh token. Supply the numeric accountId from app.basecamp.com on each call. Use get_project to find enabled tool IDs. Replace expired tokens here.",
  description: "Check project schedules, assignments and to-do lists. With approval, organize lists, create and schedule to-dos, mark them complete or reopen them.",
}, [
  get("list_projects", "List accessible projects, active by default.", "/{accountId}/projects.json", basecampStatus),
  get("get_project", "Find enabled tools and their IDs in the project dock.", "/{accountId}/projects/{projectId}.json", { accountId, projectId: numericId }),
  get("list_project_people", "List people on a project.", "/{accountId}/projects/{projectId}/people.json", { ...basecampPage, projectId: numericId }),
  get("list_due_assignments", "Check your assignments by deadline.", "/{accountId}/my/assignments/due.json",
    { accountId, scope: choice("overdue", "due_today", "due_tomorrow", "due_later_this_week", "due_next_week", "due_later") }),
  get("get_todo_set", "Inspect the project's to-do set using the dock's todoset ID.", "/{accountId}/todosets/{todoSetId}.json", { accountId, todoSetId: numericId }),
  get("list_todo_lists", "Find lists in a to-do set.", todoLists, { ...basecampStatus, todoSetId: numericId }),
  get("get_todo_list", "Inspect a to-do list or group and its progress.", "/{accountId}/todolists/{todoListId}.json", { accountId, todoListId: numericId }),
  get("list_todo_groups", "List groups within a to-do list.", todoGroups, { ...basecampPage, todoListId: numericId }),
  get("list_todos", "Review pending to-dos in a list or group. Set completed to true for finished work.", todos,
    { ...basecampStatus, todoListId: numericId, "completed?": bool }),
  get("get_todo", "Check one to-do's dates, assignees and completion.", "/{accountId}/todos/{todoId}.json", todo),
  get("list_schedule_entries", "Browse events using the dock's schedule ID.", scheduleEntries, { ...basecampStatus, scheduleId: numericId }),
  get("get_schedule_entry", "Check the time and participants of one event.", "/{accountId}/schedule_entries/{entryId}.json", { accountId, entryId: numericId }),
  write("create_todo_list", "Create one list in a project's to-do set.", "POST", todoLists, { accountId, todoSetId: numericId, name }),
  write("create_todo_group", "Add a named group to one to-do list.", "POST", todoGroups, { accountId, todoListId: numericId, name }),
  write("create_todo", "Add one unassigned to-do, optionally with a due date.", "POST", todos,
    { accountId, todoListId: numericId, content: name, "due_on?": date }),
  write("rename_todo", "Change a to-do's title only.", "PUT", "/{accountId}/todos/{todoId}.json", { ...todo, content: name }),
  write("set_todo_due_date", "Set a to-do's deadline without changing its assignees.", "PUT", "/{accountId}/todos/{todoId}.json", { ...todo, due_on: date }),
  write("complete_todo", "Mark one to-do complete.", "POST", completion, todo, undefined, json),
  write("reopen_todo", "Undo completion without deleting the to-do.", "DELETE", completion, todo, undefined, json),
  write("create_all_day_entry", "Publish one all-day event without inviting participants.", "POST", scheduleEntries,
    { accountId, scheduleId: numericId, summary: name, date }, ({ summary, date }) => ({ summary, starts_at: date, ends_at: date, all_day: true, notify: false })),
]);

// Harvest uses cursors for directory lists and page numbers for timesheets.
// Override the 2,000-record default even when no page size was supplied.
const harvestPage = { "page?": page, "per_page?": limit };
const directory = {
  "cursor?": { ...text("Only the cursor value from links.next, keeping the same filters", 2048), pattern: "^[A-Za-z0-9_+/-]+={0,2}$" },
  "per_page?": limit, "is_active?": bool,
};
const entry = "/time_entries/{entryId}";
const entryFields = { project_id: int(), task_id: int(), spent_date: date, "notes?": notes };
const hours = { type: "number", minimum: 0.01, maximum: 24, description: "Duration in decimal hours" };
const clock = { ...text("Local time, e.g. 9:00am", 7), pattern: "^(?:[1-9]|1[0-2]):[0-5]\\d(?:am|pm)$", examples: ["9:00am"] };

const harvest = service({
  id: "harvest", name: "Harvest", category, base: "https://api.harvestapp.com/v2",
  url: "https://id.getharvest.com/developers", verify: "/users/me",
  headers: { Authorization: "Bearer {token}", "Harvest-Account-ID": "{account}", "User-Agent": userAgent },
  help: "Create a personal access token in Harvest Developers. Enter accountId:token using the numeric Harvest account ID, not a Forecast ID. Check get_company for the time entry mode and list_my_project_assignments for project and task IDs.",
  description: "Review clients, assigned projects, tasks and timesheets. With approval, record time, correct hours or notes and control timers.",
}, [
  get("get_current_user", "Find your Harvest user ID and account role.", "/users/me"),
  get("get_company", "Check wants_timestamp_timers: true uses start/end times, false uses durations.", "/company"),
  get("list_my_project_assignments", "Find your assigned projects and their task IDs for time tracking.", "/users/me/project_assignments?per_page=25", harvestPage),
  get("list_clients", "Find clients by active status.", "/clients?per_page=25", directory),
  get("get_client", "Inspect one client.", "/clients/{clientId}", { clientId: numericId }),
  get("list_projects", "Find projects by client and active status.", "/projects?per_page=25", { ...directory, "client_id?": int() }),
  get("get_project", "Check a project's dates, client and status.", "/projects/{projectId}", { projectId: numericId }),
  get("list_project_tasks", "List task assignments for one project. Use task.id, not the assignment ID, to track time.",
    "/projects/{projectId}/task_assignments?per_page=25", { projectId: numericId, ...harvestPage, "is_active?": bool }),
  get("list_tasks", "Browse account tasks by active status.", "/tasks?per_page=25", directory),
  get("get_task", "Inspect a single time-tracking task.", "/tasks/{taskId}", { taskId: numericId }),
  dateRange(get("list_time_entries", "Filter time entries by date, project, task, user, client, timer or approval state.", "/time_entries?per_page=25", {
    ...harvestPage, "from?": date, "to?": date, "project_id?": int(), "task_id?": int(), "user_id?": int(), "client_id?": int(),
    "is_running?": bool, "approval_status?": choice("unsubmitted", "submitted", "approved"),
  })),
  get("get_time_entry", "Check an entry's hours, notes, timer and lock state.", entry, { entryId: numericId }),
  get("get_project_time_report", "Summarize time by project for up to 365 days, inclusive.", "/reports/time/projects?per_page=25",
    { from: date, to: date, ...harvestPage }, ({ from, to, ...paging }) => {
      if (from > to || Date.parse(to) - Date.parse(from) >= 365 * 86400000) throw problemError(problems.arguments);
      return { from: from.replaceAll("-", ""), to: to.replaceAll("-", ""), ...paging };
    }),
  write("create_time_entry", "Log your completed work in decimal hours (duration accounts).", "POST", "/time_entries", { ...entryFields, hours }),
  write("create_timestamp_entry", "Log your completed work with local start and end times (timestamp accounts).", "POST", "/time_entries",
    { ...entryFields, started_time: clock, ended_time: { ...clock, examples: ["10:00am"] } }),
  write("start_timer", "Start a new timer for yourself on an assigned project and task.", "POST", "/time_entries", entryFields),
  write("update_time_entry_hours", "Replace a time entry's duration in decimal hours (duration accounts).", "PATCH", entry, { entryId: numericId, hours }),
  write("update_time_entry_notes", "Replace only the notes of an editable time entry.", "PATCH", entry, { entryId: numericId, notes }),
  write("stop_timer", "Stop a running entry by ID.", "PATCH", `${entry}/stop`, { entryId: numericId }),
  write("restart_timer", "Resume tracking on a stopped entry.", "PATCH", `${entry}/restart`, { entryId: numericId }),
]);

// Float v3 calls allocations /tasks. The separate /project-tasks resources
// define the work, without scheduling people or adding them to the project.
const floatPage = { "page?": page, "per-page?": limit };
const active = { ...int(0, 1), description: "1 for active, 0 for archived" };
const floatDates = { start_date: date, end_date: date };
const floatSchedule = { ...floatPage, ...floatDates, "project_id?": int(), "phase_id?": int(), "people_id?": int(), "task_meta_id?": int() };
const float = service({
  id: "float", name: "Float", category, base: "https://api.float.com/v3",
  url: "https://developer.float.com/overview_authentication.html", verify: "/projects?fields=project_id&per-page=1",
  headers: { ...bearer, "User-Agent": "FlatClaw (hi@flatclaw.org)" },
  help: "Use the Float API token from Account Settings > Integrations, without the Bearer prefix. It acts as the account owner. Use people_id for scheduled people, task_meta_id for project tasks and task_id for allocations.",
  description: "Check staffing, allocations, logged time and milestones. With approval, plan phases, add project tasks and milestones or update allocation notes.",
}, [
  get("list_projects", "Find projects by client, code or active status.", "/projects?fields=project_id,name,project_code,client_id,active,status,start_date,end_date",
    { ...floatPage, "client_id?": int(), "project_code?": name, "active?": active }),
  get("get_project", "Inspect one project's schedule and status.", "/projects/{projectId}", { projectId: numericId }),
  get("list_clients", "Find client IDs for project and milestone filters.", "/clients", floatPage),
  get("list_departments", "Find department IDs for filtering people.", "/departments", floatPage),
  get("list_people", "Find scheduled people by department or active status.", "/people?fields=people_id,name,job_title,department,active,work_days_hours",
    { ...floatPage, "department_id?": int(), "active?": active }),
  get("get_person", "Check one person's schedule availability and work days.", "/people/{personId}", { personId: numericId }),
  get("list_phases", "List project phases by project or active status.", "/phases", { ...floatPage, "project_id?": int(), "active?": active }),
  get("get_phase", "Check one phase's name, notes and dates.", "/phases/{phaseId}", { phaseId: numericId }),
  get("list_project_tasks", "Find project task names and task_meta_id values.", "/project-tasks", { ...floatPage, "project_id?": int() }),
  get("get_project_task", "Inspect one project task by task_meta_id.", "/project-tasks/{taskMetaId}", { taskMetaId: numericId }),
  get("list_milestones", "Filter milestones by client, project or phase.", "/milestones", { ...floatPage, "client_id?": int(), "project_id?": int(), "phase_id?": int() }),
  get("get_milestone", "Inspect the dates and project of one milestone.", "/milestones/{milestoneId}", { milestoneId: numericId }),
  dateRange(get("list_allocations", "Check scheduled allocations by date, person, project, phase or task.", "/tasks",
    { ...floatSchedule, "status?": { ...int(1, 3), description: "1 tentative, 2 confirmed, 3 complete" } }), "start_date", "end_date"),
  get("get_allocation", "Inspect one allocation by task_id, not task_meta_id.", "/tasks/{taskId}", { taskId: numericId }),
  dateRange(get("list_logged_time", "Compare logged hours with allocations for a date range.", "/logged-time", floatSchedule), "start_date", "end_date"),
  dateRange(write("create_phase", "Plan one named phase in a project.", "POST", "/phases",
    { project_id: int(), name, ...floatDates, "notes?": notes }), "start_date", "end_date"),
  write("rename_phase", "Change only the name of one phase.", "PATCH", "/phases/{phaseId}", { phaseId: numericId, name }),
  write("create_project_task", "Define a task for a project or phase without allocating anyone.", "POST", "/project-tasks",
    { project_id: int(), "phase_id?": int(), task_name: name }),
  write("create_milestone", "Add a one-day milestone to a project or phase.", "POST", "/milestones",
    { project_id: int(), "phase_id?": int(), name: { ...name, maxLength: 120 }, date }),
  write("update_allocation_notes", "Replace notes on an allocation without changing the assignee or schedule.", "PATCH", "/tasks/{taskId}", { taskId: numericId, notes }),
]);

const everId = { ...text("Everhour ID including its platform prefix", 160), pattern: "^[a-z][a-z0-9]{0,15}:[A-Za-z0-9_-][A-Za-z0-9_.:-]*$", examples: ["ev:123"] };
const internalId = { ...text("Internal Everhour ID (ev: followed by digits)", 22), pattern: "^ev:[1-9][0-9]{0,18}$", examples: ["ev:123"] };
const everPage = { "page?": page, "limit?": limit };
const everDates = { ...everPage, from: date, to: date };
const query = { ...name, description: "Name to search for" };
const comment = { ...notes, maxLength: 1000 };
const timer = { task: everId, "comment?": comment };
const everhour = service({
  id: "everhour", name: "Everhour", category, base: "https://api.everhour.com",
  url: "https://app.everhour.com/#/account/profile", verify: "/timers/current", headers: { "X-Api-Key": "{token}" },
  help: "Copy the API key at the bottom of your Everhour profile. It inherits your team permissions. Keep ID prefixes such as ev: or as: when selecting projects and tasks. Create sections and tasks in internal Everhour projects only.",
  description: "Search projects and tasks, compare estimates with time records and check your timer. With approval, organize internal tasks, log time or start and stop tracking.",
}, [
  get("list_projects", "Find accessible projects by name or integration code (ev for internal).", "/projects?limit=25",
    { ...everPage, "query?": query, "platform?": choice("ev", "as", "b3", "b2", "pv", "gh", "in", "tr", "jr") }),
  get("get_project", "Check one project and its members.", "/projects/{projectId}", { projectId: everId }),
  get("list_project_sections", "Find section names and IDs within a project.", "/projects/{projectId}/sections", { projectId: everId }),
  get("list_project_tasks", "Browse tasks in a project by name, optionally excluding closed tasks.", "/projects/{projectId}/tasks?limit=25",
    { projectId: everId, ...everPage, "query?": query, "exclude-closed?": bool }),
  get("search_tasks", "Find tasks across projects by name.", "/tasks/search?limit=25", { query, "project?": everId, "limit?": limit, "searchInClosed?": bool }),
  get("get_task", "Inspect one task, including time totals and estimate.", "/tasks/{taskId}", { taskId: everId }),
  get("list_users", "Find team members by name or email, including removed members.", "/team/users?limit=25", { "query?": query, "limit?": limit }),
  get("get_current_timer", "Check your timer before starting or stopping tracking.", "/timers/current"),
  dateRange(get("list_my_time", "Review your time records between two dates.", "/users/me/time?limit=25", everDates)),
  dateRange(get("list_task_time", "Review time logged against one task by date.", "/tasks/{taskId}/time?limit=25", { taskId: everId, ...everDates })),
  dateRange(get("list_project_time", "Review time across one project's tasks by date.", "/projects/{projectId}/time?limit=25", { projectId: everId, ...everDates })),
  get("get_time_record", "Read a single time record and check its lock state.", "/time/{timeId}", { timeId: numericId }),
  write("create_section", "Add a section to an internal project.", "POST", "/projects/{projectId}/sections", { projectId: internalId, name }),
  write("create_task", "Create a task in an internal project with an optional section and deadline.", "POST", "/projects/{projectId}/tasks",
    { projectId: internalId, name, "section?": int(), "dueOn?": date, "description?": notes }),
  write("set_task_status", "Close or reopen an internal task.", "PUT", "/tasks/{taskId}", { taskId: internalId, status: choice("closed", "open") }),
  write("set_task_estimate", "Replace the complete task estimate, including any per-user breakdown, with one overall estimate.", "PUT", "/tasks/{taskId}/estimate",
    { taskId: everId, minutes: int(1, 60000) }, ({ minutes }) => ({ type: "overall", total: minutes * 60 })),
  write("add_time", "Add whole minutes to your task for this date. Existing time is increased, not replaced.", "POST", "/time",
    { ...timer, date, minutes: int(1, 1440) }, ({ minutes, ...record }) => ({ ...record, time: minutes * 60 })),
  write("start_timer", "Start tracking a task. Everhour stops and saves any timer running on another task.", "POST", "/timers", timer),
  write("update_timer_comment", "Replace the comment on your running timer.", "PUT", "/timers/current", { comment }),
  write("stop_timer", "Stop your current timer and save the accumulated time.", "DELETE", "/timers/current"),
]);

export default [basecamp, harvest, float, everhour];
