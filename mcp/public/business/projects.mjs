import { bool, choice, get, id, int, list, object, raw, readPost, service, text, write } from "./operations.mjs";

const category = "Project management";
const name = text("Name", 255);
const notes = text("Plain-text notes", 8000);
const comment = text("Comment text", 4000);
const page = int(1, 100000);
const limit = int(1, 100);
const numericId = { type: "string", pattern: "^[1-9][0-9]{0,14}$", examples: ["123"] };
const day = "[0-9]{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12][0-9]|3[01])";
const timestamp = `${day}T(?:[01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]`;
const date = { ...text("Calendar date (YYYY-MM-DD)", 10), pattern: `^${day}$`, examples: ["2026-03-20"] };
const utc = { ...text("UTC time (YYYY-MM-DDTHH:mm:ssZ)", 20), pattern: `^${timestamp}Z$`, examples: ["2026-03-20T09:00:00Z"] };

const asanaPage = { "offset?": text("Offset from next_page.offset", 2048) };
const asanaTasks = "limit=50&opt_fields=name,completed,due_on,assignee.name";
const asanaTaskFields = { name, "notes?": notes, "due_on?": date, "assignee?": id };
const asanaTaskData = ({ taskId, ...data }) => ({ data });

const asana = service({
  id: "asana", name: "Asana", category, base: "https://app.asana.com/api/1.0",
  url: "https://app.asana.com/0/my-apps", verify: "/users/me",
  help: "Generate a personal access token in the Asana developer console. Reads use users:read, workspaces:read, projects:read, tasks:read and stories:read. Changes use tasks:write, stories:write or projects:write.",
  description: "Review projects, assigned work and dependencies. Create, schedule, move and complete tasks or add comments with approval.",
}, [
  get("list_workspaces", "Find workspaces.", "/workspaces?limit=25", asanaPage),
  get("list_projects", "List workspace projects.", "/workspaces/{workspaceId}/projects?limit=25", { ...asanaPage, "archived?": bool }),
  get("list_tasks", "Check project tasks, owners and due dates.", `/projects/{projectId}/tasks?${asanaTasks}`, asanaPage),
  get("list_users", "Find workspace members and assignee IDs.", "/users?workspace={workspaceId}&limit=50", asanaPage),
  get("get_project", "Read project details, dates, owner and status.", "/projects/{projectId}"),
  get("list_sections", "List sections in project order.", "/projects/{projectId}/sections?limit=50", asanaPage),
  get("list_section_tasks", "Check tasks in one project section.", `/sections/{sectionId}/tasks?${asanaTasks}`, asanaPage),
  get("list_my_tasks", "Find your incomplete tasks in a workspace.", `/tasks?workspace={workspaceId}&assignee=me&completed_since=now&${asanaTasks}`, asanaPage),
  get("get_task", "Read task notes, owner, dates and project memberships.", "/tasks/{taskId}"),
  get("list_subtasks", "Review subtasks, owners and completion.", `/tasks/{taskId}/subtasks?${asanaTasks}`, asanaPage),
  get("list_dependencies", "Find tasks blocking this task.", `/tasks/{taskId}/dependencies?${asanaTasks}`, asanaPage),
  get("list_stories", "Read comments and changes on a task.", "/tasks/{taskId}/stories?limit=50&opt_fields=created_at,created_by.name,resource_subtype,text", asanaPage),
  write("create_task", "Create a task in a project, optionally with an owner and deadline.", "POST", "/tasks",
    { projectId: id, ...asanaTaskFields }, ({ projectId, ...data }) => ({ data: { ...data, projects: [projectId] } })),
  write("create_subtask", "Add a subtask to an existing task.", "POST", "/tasks/{taskId}/subtasks", asanaTaskFields, asanaTaskData),
  write("update_task", "Set the task name and optionally replace notes, owner or due date.", "PUT", "/tasks/{taskId}", asanaTaskFields, asanaTaskData),
  write("set_task_due_date", "Set a task's due date without a time.", "PUT", "/tasks/{taskId}", { due_on: date }, asanaTaskData),
  write("set_task_completed", "Complete or reopen a task.", "PUT", "/tasks/{taskId}", { completed: bool }, asanaTaskData),
  write("add_comment", "Post a plain-text comment on a task.", "POST", "/tasks/{taskId}/stories", { text: comment }, asanaTaskData),
  write("create_section", "Create a section in a project.", "POST", "/projects/{projectId}/sections", { name }, ({ name }) => ({ data: { name } })),
  write("move_task_to_section", "Place a task in a section, replacing its previous section in that project.", "POST", "/sections/{sectionId}/addTask",
    { taskId: id }, ({ taskId }) => ({ data: { task: taskId } })),
]);

const millis = { ...int(0), description: "Unix time in milliseconds" };
const clickupFilters = {
  "page?": int(0, 100000), "include_closed?": bool, "subtasks?": bool, "due_date_gt?": millis, "due_date_lt?": millis,
  "order_by?": choice("id", "created", "updated", "due_date"), "reverse?": bool,
};
const clickupTaskFields = {
  name, "description?": notes, "status?": text("Status defined on the list", 100),
  "priority?": { ...int(1, 4), description: "1 urgent, 2 high, 3 normal, 4 low" }, "due_date?": millis, "due_date_time?": bool,
};

const clickup = service({
  id: "clickup", name: "ClickUp", category, base: "https://api.clickup.com/api/v2",
  url: "https://clickup.com/api", verify: "/user", headers: raw,
  help: "Generate a personal API token in ClickUp Settings > Apps. It inherits your workspace access: use lists you can view for reads and edit or comment on for changes.",
  description: "Browse spaces, folders, lists and tasks. With approval, manage work, post comments and build checklists.",
}, [
  get("list_workspaces", "Find authorized workspaces.", "/team"),
  get("list_tasks", "List tasks in a workspace. Pages start at zero.", "/team/{teamId}/task", clickupFilters),
  get("get_task", "Inspect a task by ID.", "/task/{taskId}"),
  get("list_spaces", "List spaces in a workspace.", "/team/{teamId}/space", { "archived?": bool }),
  get("list_folders", "Browse folders in a space.", "/space/{spaceId}/folder", { "archived?": bool }),
  get("list_folderless_lists", "Find lists directly under a space.", "/space/{spaceId}/list", { "archived?": bool }),
  get("list_folder_lists", "Find lists in a folder.", "/folder/{folderId}/list", { "archived?": bool }),
  get("get_list", "Inspect list details and available statuses.", "/list/{listId}"),
  get("list_members", "Find members with access to a list.", "/list/{listId}/member"),
  get("list_tasks_in_list", "Filter tasks within one list. Pages start at zero.", "/list/{listId}/task", clickupFilters),
  get("list_comments", "Read task comments. Continue with the oldest comment's date and ID.", "/task/{taskId}/comment",
    { "before?": object({ start: millis, start_id: id }) }, ({ before }) => before ?? {}),
  write("create_task", "Create a task, or a subtask with a parent in this list.", "POST", "/list/{listId}/task",
    { ...clickupTaskFields, "parent?": id, "assignees?": list(int(), 10), "tags?": list(text("Tag name", 100), 10) }),
  write("update_task", "Set the task name and optionally change description, priority, status or due date.", "PUT", "/task/{taskId}", clickupTaskFields),
  write("set_task_status", "Move a task to an existing list status.", "PUT", "/task/{taskId}", { status: text("Exact list status", 100) }),
  write("schedule_task", "Set a task deadline and optionally its start time.", "PUT", "/task/{taskId}",
    { due_date: millis, "due_date_time?": bool, "start_date?": millis, "start_date_time?": bool }),
  write("add_comment", "Comment on a task without notifying all workspace members.", "POST", "/task/{taskId}/comment",
    { comment_text: comment }, ({ comment_text }) => ({ comment_text, notify_all: false })),
  write("create_checklist", "Add a named checklist to a task.", "POST", "/task/{taskId}/checklist", { name }),
  write("add_checklist_item", "Add a checklist item with an optional member ID.", "POST", "/checklist/{checklistId}/checklist_item", { name, "assignee?": int() }),
]);

// Documents are fixed at definition time. Only variables come from tool inputs.
const graph = (name, description, fields, query) =>
  readPost(name, description, "", fields, variables => ({ query, variables }));
const mutation = (name, description, fields, query, variables = args => args) =>
  write(name, description, "POST", "", fields, args => ({ query, variables: variables(args) }));

const mondayPage = { "page?": page, "limit?": limit };
const mondayItems = "cursor items { id name updated_at group { id title } column_values { id text } }";
const monday = service({
  id: "monday", name: "monday.com", category, base: "https://api.monday.com/v2",
  url: "https://developer.monday.com/api-reference/docs/authentication", headers: raw,
  verify: { path: "", body: { query: "query { me { id } }" } },
  help: "Use a personal API token from the Developer Center. Reads use me:read, boards:read, workspaces:read, users:read or updates:read. Changes use boards:write or updates:write.",
  description: "Explore boards, groups, columns and item discussions. With approval, create items, move them, change status or post an update.",
}, [
  graph("list_boards", "List boards and their descriptions.", mondayPage,
    "query Boards($limit: Int = 25, $page: Int = 1) { boards(limit: $limit, page: $page) { id name description } }"),
  graph("list_items", "Review recent board items.", {},
    "query { boards(limit:5) { name items_page(limit:10) { items { id name updated_at } } } }"),
  graph("list_workspaces", "Find workspaces by page, starting at 1.", mondayPage,
    "query Workspaces($limit: Int = 25, $page: Int = 1) { workspaces(limit: $limit, page: $page) { id name } }"),
  graph("list_users", "Look up user names and IDs.", mondayPage,
    "query Users($limit: Int = 25, $page: Int = 1) { users(limit: $limit, page: $page) { id name } }"),
  graph("get_board", "Read board details, group IDs and column types.", { boardId: id },
    "query Board($boardId: ID!) { boards(ids: [$boardId]) { id name description groups { id title } columns { id title type } } }"),
  graph("list_board_items", "Start paging through a board's items and column values.", { boardId: id, "limit?": limit },
    `query BoardItems($boardId: ID!, $limit: Int! = 25) { boards(ids: [$boardId]) { items_page(limit: $limit) { ${mondayItems} } } }`),
  graph("find_items", "Find items matching a value in one board column.", { boardId: id, columnId: id, value: text("Column value"), "limit?": limit },
    `query FindItems($boardId: ID!, $columnId: String!, $value: String!, $limit: Int! = 25) {
      items_page_by_column_values(board_id: $boardId, columns: [{column_id: $columnId, column_values: [$value]}], limit: $limit) { ${mondayItems} }
    }`),
  graph("next_items_page", "Continue a board or column lookup using its returned cursor.", { cursor: text("Page cursor", 4096), "limit?": limit },
    `query NextItems($cursor: String!, $limit: Int! = 25) { next_items_page(cursor: $cursor, limit: $limit) { ${mondayItems} } }`),
  graph("get_item", "Inspect an item, its board, group, values and subitems.", { itemId: id },
    `query Item($itemId: ID!) { items(ids: [$itemId]) {
      id name updated_at board { id name } group { id title } column_values { id text } subitems { id name }
    } }`),
  graph("list_updates", "Read item updates and replies, newest first.", { itemId: id, ...mondayPage },
    `query Updates($itemId: ID!, $limit: Int = 25, $page: Int = 1) { items(ids: [$itemId]) {
      updates(limit: $limit, page: $page) { id created_at text_body creator { name } replies { id text_body } }
    } }`),
  mutation("create_group", "Add a named group to a board.", { boardId: id, name },
    "mutation Group($boardId: ID!, $name: String!) { create_group(board_id: $boardId, group_name: $name) { id title } }"),
  mutation("create_item", "Create an item on a board, optionally in a specific group.", { boardId: id, name, "groupId?": id },
    "mutation CreateItem($boardId: ID!, $name: String!, $groupId: String) { create_item(board_id: $boardId, item_name: $name, group_id: $groupId) { id name } }"),
  mutation("create_subitem", "Add a subitem beneath an item.", { itemId: id, name },
    "mutation Subitem($itemId: ID!, $name: String!) { create_subitem(parent_item_id: $itemId, item_name: $name) { id name } }"),
  mutation("move_item_to_group", "Move an item and its subitems to another group on the same board.", { itemId: id, groupId: id },
    "mutation MoveItem($itemId: ID!, $groupId: String!) { move_item_to_group(item_id: $itemId, group_id: $groupId) { id group { id title } } }"),
  mutation("set_item_status", "Set an existing status label in one status column.", { boardId: id, itemId: id, columnId: id, label: text("Existing label", 100) },
    `mutation Status($boardId: ID!, $itemId: ID!, $columnId: String!, $value: JSON!) {
      change_column_value(board_id: $boardId, item_id: $itemId, column_id: $columnId, value: $value) { id }
    }`, ({ label, ...ids }) => ({ ...ids, value: JSON.stringify({ label }) })),
  mutation("create_update", "Post a plain-text update on an item.", { itemId: id, text: comment },
    "mutation Update($itemId: ID!, $text: String!) { create_update(item_id: $itemId, body: $text) { id text_body } }",
    ({ itemId, text }) => ({ itemId, text: text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll("\n", "<br>") })),
]);

const linearPage = { "after?": text("Previous page's endCursor", 2048) };
const pageInfo = "pageInfo { hasNextPage endCursor }";
const issueFields = "id identifier title state { id name } assignee { id name } dueDate url";
const issuePage = `nodes { ${issueFields} } ${pageInfo}`;
const issueTitle = text("Issue title", 255);
const issuePriority = { ...int(0, 4), description: "0 no priority, 1 urgent, 2 high, 3 normal, 4 low" };
const changeIssue = (name, description, fields) => mutation(name, description, { issueId: id, ...fields },
  `mutation ChangeIssue($issueId: String!, $input: IssueUpdateInput!) { issueUpdate(id: $issueId, input: $input) { success issue { ${issueFields} } } }`,
  ({ issueId, ...input }) => ({ issueId, input }));

const linear = service({
  id: "linear", name: "Linear", category, base: "https://api.linear.app/graphql",
  url: "https://linear.app/settings/api", headers: raw,
  verify: { path: "", body: { query: "query { viewer { id } }" } },
  help: "Create a personal API key for the relevant teams with Read. Add Create issues, Create comments or Write only for the changes you need.",
  description: "Search issues and review projects, cycles and team workflows. With approval, create, assign, prioritize, schedule and discuss issues.",
}, [
  graph("list_issues", "See recent issues and owners.", linearPage,
    `query Issues($after: String) { issues(first: 25, after: $after) { ${issuePage} } }`),
  graph("list_projects", "Review projects and target dates.", linearPage,
    `query Projects($after: String) { projects(first: 25, after: $after) { nodes { id name description targetDate url } ${pageInfo} } }`),
  graph("list_teams", "List visible teams and their issue prefixes.", linearPage,
    `query Teams($after: String) { teams(first: 50, after: $after) { nodes { id name key } ${pageInfo} } }`),
  graph("list_team_members", "Find people to assign issues to.", { teamId: id, ...linearPage },
    `query Members($teamId: String!, $after: String) { team(id: $teamId) { members(first: 50, after: $after) { nodes { id name displayName } ${pageInfo} } } }`),
  graph("list_workflow_states", "Look up a team's workflow states before changing status.", { teamId: id, ...linearPage },
    `query States($teamId: String!, $after: String) { team(id: $teamId) { states(first: 50, after: $after) { nodes { id name type position } ${pageInfo} } } }`),
  graph("list_cycles", "Get the team's cycles and dates.", { teamId: id, ...linearPage },
    `query Cycles($teamId: String!, $after: String) { team(id: $teamId) { cycles(first: 25, after: $after) { nodes { id number name startsAt endsAt } ${pageInfo} } } }`),
  graph("list_my_issues", "Review issues assigned to you.", linearPage,
    `query Assigned($after: String) { viewer { assignedIssues(first: 25, after: $after) { ${issuePage} } } }`),
  graph("list_team_issues", "Review issues from one team.", { teamId: id, ...linearPage },
    `query TeamIssues($teamId: String!, $after: String) { team(id: $teamId) { issues(first: 25, after: $after) { ${issuePage} } } }`),
  graph("list_project_issues", "Review issues in a project.", { projectId: id, ...linearPage },
    `query ProjectIssues($projectId: String!, $after: String) { project(id: $projectId) { issues(first: 25, after: $after) { ${issuePage} } } }`),
  graph("search_issues", "Search issue text across teams or within one team.", { term: text("Search terms"), "teamId?": id, ...linearPage },
    `query Search($term: String!, $teamId: String, $after: String) { searchIssues(term: $term, teamId: $teamId, first: 25, after: $after) { ${issuePage} } }`),
  graph("get_issue", "Inspect an issue by UUID or identifier, including its description and project.", { issueId: id },
    `query Issue($issueId: String!) { issue(id: $issueId) { ${issueFields} description priority team { id name } project { id name } cycle { id number } } }`),
  graph("list_comments", "Read discussion on an issue.", { issueId: id, ...linearPage },
    `query Comments($issueId: String!, $after: String) { issue(id: $issueId) { comments(first: 25, after: $after) { nodes { id body createdAt user { name } } ${pageInfo} } } }`),
  mutation("create_issue", "Create a team issue, optionally assigning it to a member, project or cycle.",
    { teamId: id, title: issueTitle, "description?": notes, "assigneeId?": id, "projectId?": id, "cycleId?": id, "stateId?": id, "priority?": issuePriority, "dueDate?": date },
    `mutation NewIssue($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { ${issueFields} } } }`, input => ({ input })),
  changeIssue("update_issue", "Set an issue's title and optionally replace its description or priority.", { title: issueTitle, "description?": notes, "priority?": issuePriority }),
  changeIssue("set_issue_state", "Move an issue to a workflow state in its team.", { stateId: id }),
  changeIssue("assign_issue", "Assign an issue to a member by user ID.", { assigneeId: id }),
  changeIssue("schedule_issue", "Set an issue's due date and optionally its cycle.", { dueDate: date, "cycleId?": id }),
  mutation("add_comment", "Post a comment using the issue UUID.", { issueId: id, text: comment },
    "mutation Comment($issueId: String!, $text: String!) { commentCreate(input: {issueId: $issueId, body: $text}) { success comment { id url } } }"),
]);

const trelloPosition = choice("top", "bottom");
const trelloFilter = choice("open", "closed", "all");
const trello = service({
  id: "trello", name: "Trello", category, base: "https://api.trello.com/1",
  url: "https://trello.com/app-key", verify: "/members/me?fields=username",
  headers: { Authorization: 'OAuth oauth_consumer_key="{key}", oauth_token="{token}"' },
  help: "Get your API key and generate a user token from its Token link. Enter key:token. Select read for browsing and write only for card, list, checklist or comment changes.",
  description: "Search Trello boards and cards, review activity and checklists, and make approved changes to lists and cards.",
}, [
  get("list_boards", "Find your boards, optionally including closed boards.", "/members/me/boards?fields=name,closed,url,idOrganization", { "filter?": trelloFilter }),
  get("get_board", "Inspect a board and its description.", "/boards/{boardId}?fields=name,desc,closed,url,idOrganization"),
  get("list_lists", "Get board lists and their IDs in display order.", "/boards/{boardId}/lists", { "filter?": trelloFilter }),
  get("list_board_members", "Identify the members of a board.", "/boards/{boardId}/members"),
  get("list_labels", "Find board labels and their colors.", "/boards/{boardId}/labels", { "limit?": limit }),
  get("list_board_cards", "Review open cards across the board.", "/boards/{boardId}/cards"),
  get("list_cards", "Read the cards in a list.", "/lists/{listId}/cards"),
  get("search_cards", "Use Trello search terms, optionally restricted to one board. Pages start at zero.", "/search?modelTypes=cards&card_list=true",
    { query: text("Card search terms"), "idBoards?": id, "cards_limit?": limit, "cards_page?": int(0, 100), "partial?": bool }),
  get("get_card", "Inspect a card, including its list, labels, owners and due date.", "/cards/{cardId}?members=true&member_fields=fullName,username&list=true"),
  get("list_checklists", "Review checklists and their items on a card.", "/cards/{cardId}/checklists?checkItems=all"),
  get("list_comments", "Read card comments in pages of 50, starting at page zero.", "/cards/{cardId}/actions?filter=commentCard", { "page?": int(0, 19) }),
  get("list_board_activity", "Review board activity, optionally by action type.", "/boards/{boardId}/actions",
    { "filter?": choice("createCard", "updateCard", "commentCard", "updateCard:idList"), "page?": int(0, 100), "limit?": limit }),
  write("create_list", "Add a list to a board.", "POST", "/boards/{boardId}/lists", { name, "pos?": trelloPosition }),
  write("create_card", "Create a card in the selected list.", "POST", "/cards", { idList: id, name, "desc?": notes, "due?": utc, "pos?": trelloPosition }),
  write("update_card", "Set a card title and optionally its description or deadline.", "PUT", "/cards/{cardId}", { name, "desc?": notes, "due?": utc }),
  write("move_card", "Move a card to a list, optionally at the top or bottom.", "PUT", "/cards/{cardId}", { idList: id, "pos?": trelloPosition }),
  write("set_card_archived", "Archive a card (closed=true) or restore it (false).", "PUT", "/cards/{cardId}", { closed: bool }),
  write("add_comment", "Post a comment on a card.", "POST", "/cards/{cardId}/actions/comments", { text: comment }),
  write("create_checklist", "Add a checklist to a card.", "POST", "/cards/{cardId}/checklists", { name }),
  write("add_checklist_item", "Add an item to a checklist.", "POST", "/checklists/{checklistId}/checkItems", { name, "checked?": bool }),
  write("set_checklist_item_state", "Check or uncheck a card checklist item.", "PUT", "/cards/{cardId}/checkItem/{checkItemId}", { state: choice("complete", "incomplete") }),
]);

const shortcutSearch = {
  query: text("Search terms or Shortcut search operators"), "page_size?": limit, "detail?": choice("slim", "full"),
  "next?": text("Only the next parameter from the returned next path, not the URL", 2048),
};
const storyFields = { name, "description?": notes, "story_type?": choice("feature", "bug", "chore"), "estimate?": int(0, 10000), "deadline?": utc };
const shortcut = service({
  id: "shortcut", name: "Shortcut", category, base: "https://api.app.shortcut.com/api/v3",
  url: "https://app.shortcut.com/settings/account/api-tokens", verify: "/member", headers: { "Shortcut-Token": "{token}" },
  help: "Generate an API token in Account Settings. Tokens inherit your full Shortcut access; use an account with only the workspace visibility and story editing rights you need.",
  description: "Search stories and epics, check teams, workflows and iterations, then create or move stories and update tasks with approval.",
}, [
  get("list_workflows", "Look up workflows and state IDs for creating or moving stories.", "/workflows"),
  get("list_members", "Find member IDs in the workspace.", "/members", { "disabled?": bool }),
  get("list_teams", "Browse Shortcut teams and their group IDs.", "/groups", { "archived?": bool }),
  get("list_team_stories", "Page through a team's stories using a zero-based offset.", "/groups/{groupId}/stories", { "offset?": int(0), "limit?": limit },
    ({ groupId, ...params }) => ({ limit: 25, ...params })),
  get("list_iterations", "Review iterations and their dates.", "/iterations"),
  get("list_iteration_stories", "Review stories planned for an iteration.", "/iterations/{iterationId}/stories", { "includes_description?": bool }),
  get("list_epics", "Page through epics starting at page 1.", "/epics/paginated", { "page?": page, "page_size?": limit, "includes_description?": bool }),
  get("get_epic", "Read an epic and its progress.", "/epics/{epicId}"),
  get("list_epic_stories", "Find stories in an epic.", "/epics/{epicId}/stories", { "includes_description?": bool }),
  get("search_epics", "Search epics by text and filters.", "/search/epics", shortcutSearch),
  get("search_stories", "Search stories by text, owner, state or other criteria.", "/search/stories", shortcutSearch),
  get("get_story", "Read story details, owners and tasks.", "/stories/{storyId}"),
  get("list_comments", "Read a story's comments.", "/stories/{storyId}/comments"),
  get("get_story_history", "Trace changes to a story.", "/stories/{storyId}/history"),
  write("create_story", "Create a story in a workflow state, optionally in an epic, team or iteration.", "POST", "/stories",
    { ...storyFields, workflow_state_id: int(), "group_id?": id, "epic_id?": int(), "iteration_id?": int(), "owner_ids?": list(id, 10) }),
  write("update_story", "Set a story's name and optionally its description, type, estimate or deadline.", "PUT", "/stories/{storyId}", { storyId: numericId, ...storyFields }),
  write("move_story", "Change a story's workflow state and optionally its iteration or epic.", "PUT", "/stories/{storyId}",
    { storyId: numericId, workflow_state_id: int(), "iteration_id?": int(), "epic_id?": int() }),
  write("add_comment", "Comment on a story or reply to a comment by parent ID.", "POST", "/stories/{storyId}/comments", { text: comment, "parent_id?": int() }),
  write("create_task", "Add a task to a story.", "POST", "/stories/{storyId}/tasks", { description: text("Task description", 2048), "owner_ids?": list(id, 10) }),
  write("set_task_completed", "Check or reopen a story task.", "PUT", "/stories/{storyId}/tasks/{taskId}", { complete: bool }),
]);

const wrikePage = { "pageSize?": limit, "nextPageToken?": text("Continuation from the preceding response", 2048) };
const wrikeStatus = choice("Active", "Completed", "Deferred", "Cancelled");
const importance = choice("High", "Normal", "Low");
const wrikeTasks = {
  ...wrikePage, "title?": text("Part of the task title"), "status?": wrikeStatus, "importance?": importance, "subTasks?": bool,
  "sortField?": choice("Title", "Status", "Importance", "UpdatedDate", "CreatedDate"), "sortOrder?": choice("Asc", "Desc"),
};
const wrikeTaskQuery = ({ folderId, status, ...filters }) => ({
  pageSize: 50, ...filters, ...(status && { status: JSON.stringify([status]) }),
});
// Wrike v4 also takes POST and PUT parameters in the query, not as a JSON body.
const noBody = () => undefined;
const wrikeTaskUpdate = { query: ({ taskId, ...changes }) => changes };
const wrike = service({
  id: "wrike", name: "Wrike", category, base: "https://www.wrike.com/api/v4",
  url: "https://www.wrike.com/appconsole.htm?#/api", verify: "/contacts?me=true",
  help: "For accounts on www.wrike.com, use an OAuth access token with wsReadOnly for reads or wsReadWrite for changes. App Console permanent tokens inherit your full access.",
  description: "Explore spaces, folders and projects. Review tasks, dependencies and timelogs, and create, schedule or discuss tasks with approval.",
}, [
  get("get_profile", "Find your Wrike contact ID.", "/contacts?me=true"),
  get("list_spaces", "Find spaces by title or membership.", "/spaces", { "title?": text("Part of the space title"), "userIsMember?": bool, "withArchived?": bool }),
  get("list_folders", "Browse the folder tree or search by title and project flag.", "/folders", { ...wrikePage, "title?": text("Title contains"), "project?": bool }),
  get("list_space_folders", "Find folders and projects in a space.", "/spaces/{spaceId}/folders", { ...wrikePage, "project?": bool, "descendants?": bool }),
  get("get_folder", "Read full folder or project details.", "/folders/{folderId}"),
  get("list_workflows", "Look up workflows and their custom statuses.", "/workflows"),
  get("list_tasks", "Search account tasks by title, status or importance.", "/tasks", wrikeTasks, wrikeTaskQuery),
  get("list_folder_tasks", "Search within a folder or project, optionally including child folders.", "/folders/{folderId}/tasks",
    { ...wrikeTasks, "descendants?": bool }, wrikeTaskQuery),
  get("get_task", "Inspect task details, dates and assignees.", "/tasks/{taskId}"),
  get("list_comments", "Read task comments in plain text.", "/tasks/{taskId}/comments?plainText=true"),
  get("list_dependencies", "Review task dependencies.", "/tasks/{taskId}/dependencies"),
  get("list_timelogs", "Review time recorded against a task.", "/tasks/{taskId}/timelogs?plainText=true", wrikePage),
  write("create_task", "Create a task in a folder or project.", "POST", "/folders/{folderId}/tasks",
    { title: name, "importance?": importance, "status?": wrikeStatus }, noBody, { query: ({ folderId, ...task }) => task }),
  write("rename_task", "Change a task's title.", "PUT", "/tasks/{taskId}", { title: name }, noBody, wrikeTaskUpdate),
  write("set_task_status", "Set a standard status, including completion or reopening.", "PUT", "/tasks/{taskId}", { status: wrikeStatus }, noBody, wrikeTaskUpdate),
  write("set_task_importance", "Change a task's importance.", "PUT", "/tasks/{taskId}", { importance }, noBody, wrikeTaskUpdate),
  write("schedule_task", "Schedule a planned task with start and due dates.", "PUT", "/tasks/{taskId}", { start: date, due: date }, noBody,
    { query: ({ start, due }) => ({ dates: JSON.stringify({ type: "Planned", start, due }) }) }),
  write("add_comment", "Post a plain-text comment on a task.", "POST", "/tasks/{taskId}/comments", { text: text("Comment text", 1000) }, noBody,
    { query: ({ text }) => ({ text, plainText: true }) }),
]);

const clockPage = { "page?": page, "page-size?": limit };
const clockLookup = { ...clockPage, "name?": text("Name filter", 255), "archived?": bool };
const clockEntry = {
  start: utc, description: text("Work performed", 3000), "projectId?": id, "taskId?": id, "tagIds?": list(id, 20), "billable?": bool,
};
const clockify = service({
  id: "clockify", name: "Clockify", category, base: "https://api.clockify.me/api/v1",
  url: "https://app.clockify.me/user/settings", verify: "/user", headers: { "X-Api-Key": "{token}" },
  help: "Generate an API key in Profile Settings for a global API workspace. It inherits your access to view projects and time, track time or manage tasks and tags. Regional hosts aren't supported.",
  description: "Find clients, projects and time entries. With approval, track time, start or stop a timer and create project tasks or tags.",
}, [
  get("get_profile", "Find your user ID and default workspace.", "/user"),
  get("list_workspaces", "List workspaces available to you.", "/workspaces"),
  get("get_workspace", "Check a workspace's settings for recording time.", "/workspaces/{workspaceId}"),
  get("list_users", "Find workspace users by name.", "/workspaces/{workspaceId}/users", { ...clockPage, "name?": name }),
  get("list_clients", "Find clients by name or archived status.", "/workspaces/{workspaceId}/clients", clockLookup),
  get("list_projects", "Find projects by name, archived status or billing flag.", "/workspaces/{workspaceId}/projects", { ...clockLookup, "billable?": bool }),
  get("get_project", "Inspect a project's details.", "/workspaces/{workspaceId}/projects/{projectId}"),
  get("list_tasks", "Find project tasks by name or active status.", "/workspaces/{workspaceId}/projects/{projectId}/tasks", { ...clockPage, "name?": name, "is-active?": bool }),
  get("get_task", "Review a project's task and estimate.", "/workspaces/{workspaceId}/projects/{projectId}/tasks/{taskId}"),
  get("list_tags", "Find tags to apply to time entries.", "/workspaces/{workspaceId}/tags", clockLookup),
  get("list_time_entries", "Filter a user's time by range, project, task or running status.", "/workspaces/{workspaceId}/user/{userId}/time-entries",
    { ...clockPage, "start?": utc, "end?": utc, "project?": id, "task?": id, "in-progress?": bool, "description?": text("Description filter") }),
  get("get_time_entry", "Inspect one recorded time entry.", "/workspaces/{workspaceId}/time-entries/{entryId}"),
  write("log_time", "Record completed work with a start and end time.", "POST", "/workspaces/{workspaceId}/time-entries", { ...clockEntry, end: utc }),
  write("start_timer", "Start a running entry at the supplied time. Check for an existing timer first.", "POST", "/workspaces/{workspaceId}/time-entries", clockEntry),
  write("stop_timer", "Stop the running timer for your user ID at the supplied time.", "PATCH", "/workspaces/{workspaceId}/user/{userId}/time-entries", { end: utc }),
  write("create_task", "Create a project task with an optional time estimate in minutes.", "POST", "/workspaces/{workspaceId}/projects/{projectId}/tasks",
    { name, "estimateMinutes?": int(1, 1000000) }, ({ name, estimateMinutes }) => ({ name, ...(estimateMinutes && { estimate: `PT${estimateMinutes}M` }) })),
  write("create_tag", "Create a workspace time-entry tag.", "POST", "/workspaces/{workspaceId}/tags", { name }),
]);

// Keep single-resource POSTs distinct from /project/group and /task/batch, /task/move, etc.
const tickId = { type: "string", pattern: "^[0-9a-fA-F]{24}$", examples: ["0123456789abcdef01234567"] };
const tickTime = {
  ...text("Local date and time with numeric UTC offset (YYYY-MM-DDTHH:mm:ss+HHmm)", 28),
  pattern: `^${timestamp}(?:\\.[0-9]{3})?[+-](?:0[0-9]|1[0-4])[0-5][0-9]$`, examples: ["2026-03-20T09:00:00+0000"],
};
const tickPriority = { type: "integer", enum: [0, 1, 3, 5], description: "0 none, 1 low, 3 medium, 5 high" };
const tickStatus = list({ type: "integer", enum: [0, 2], description: "0 open, 2 completed" }, 2);
const tickTags = list(text("Tag", 100), 20);
const tickSchedule = { "startDate?": tickTime, "dueDate?": tickTime, "isAllDay?": bool, "timeZone?": text("IANA time zone", 100) };
const tickTask = { projectId: id, title: name, "content?": notes, "priority?": tickPriority, "tags?": tickTags, ...tickSchedule };
const tickUpdate = ({ taskId, ...task }) => ({ id: taskId, ...task });
const ticktick = service({
  id: "ticktick", name: "TickTick", category, base: "https://api.ticktick.com/open/v1",
  url: "https://developer.ticktick.com/manage", verify: "/project",
  help: "Use a personal token from Settings > Account > API Token or a TickTick OAuth access token. Request tasks:read for browsing and tasks:write for changes.",
  description: "Search tasks, review completed work and browse lists, tags and columns. With approval, plan tasks, add comments and organize projects.",
}, [
  get("list_projects", "Find TickTick lists and their project IDs.", "/project"),
  get("list_project_groups", "Browse the folders that organize projects.", "/project/group"),
  get("get_project", "Inspect project settings and view mode.", "/project/{projectId}"),
  get("get_project_data", "Read a project's tasks and columns.", "/project/{projectId}/data"),
  get("list_columns", "Get a project's board columns.", "/project/{projectId}/column"),
  get("list_tags", "Look up tags available for filtering.", "/tag"),
  get("get_task", "Inspect a task by project and task IDs.", "/project/{projectId}/task/{taskId}"),
  get("list_comments", "Read comments on a task.", "/project/{projectId}/task/{taskId}/comments"),
  readPost("search_tasks", "Search by keyword with optional project, tag, status and due-date filters.", "/task/search",
    { keywords: text("Search keywords"), "projectIds?": list(id), "tags?": tickTags, "status?": tickStatus, "dueFrom?": tickTime, "dueTo?": tickTime }),
  readPost("filter_tasks", "Filter up to 200 tasks by project, start range, priorities, tags or status.", "/task/filter",
    { "projectIds?": list(id), "startDate?": tickTime, "endDate?": tickTime, "priority?": list(tickPriority, 4), "tag?": tickTags, "status?": tickStatus }, args => args),
  readPost("list_completed_tasks", "Review up to 200 completions. Use narrower date ranges for more results.", "/task/completed",
    { startDate: tickTime, endDate: tickTime, "projectIds?": list(id) }),
  write("create_task", "Create a task with optional scheduling, tags and checklist items.", "POST", "/task",
    { ...tickTask, "items?": list(object({ title: name })) }),
  write("update_task", "Set a task title and optionally replace its notes, priority, tags or schedule.", "POST", "/task/{taskId}", { taskId: tickId, ...tickTask }, tickUpdate),
  write("complete_task", "Mark a task as complete.", "POST", "/project/{projectId}/task/{taskId}/complete", {}, noBody),
  write("move_task", "Move one task between projects.", "POST", "/task/move", { taskId: id, fromProjectId: id, toProjectId: id }, task => [task]),
  write("add_comment", "Post a task comment.", "POST", "/project/{projectId}/task/{taskId}/comment", { text: comment }, ({ text }) => ({ title: text })),
  write("create_project", "Create a new task list with an optional view mode.", "POST", "/project", { name, "viewMode?": choice("list", "kanban", "timeline") }),
  write("rename_project", "Rename a project.", "POST", "/project/{projectId}", { projectId: tickId, name }),
  write("create_column", "Add a column to a project board.", "POST", "/project/{projectId}/column", { name }),
]);

const togglPage = { "page?": page, "per_page?": limit, "search?": text("Name filter", 255) };
const since = { ...int(0), description: "Changes since this Unix time in seconds, including deletions" };
const togglEntry = {
  workspaceId: numericId,
  start: utc, description: text("Work performed", 1000), "project_id?": int(), "task_id?": int(), "tag_ids?": list(int(), 20), "billable?": bool,
};
// Toggl requires the numeric workspace ID in both the path and the entry.
const togglBody = ({ workspaceId, ...entry }) => ({ workspace_id: Number(workspaceId), created_with: "FlatClaw", ...entry });
const toggl = service({
  id: "toggl", name: "Toggl Track", category, base: "https://api.track.toggl.com/api/v9",
  url: "https://track.toggl.com/profile", verify: "/me/workspaces", headers: { Authorization: "Basic {toggl}" },
  help: "Use the API token from your Toggl Track profile, not your password. It inherits workspace read and time-tracking rights. Task, client and tag changes require the corresponding role and plan.",
  description: "Review projects, tasks, clients and tracked time. With approval, log work, run timers or add tasks, clients and tags.",
}, [
  get("list_workspaces", "Find workspace IDs for project and time tracking operations.", "/me/workspaces", { "since?": since }),
  get("get_workspace", "Inspect a specific workspace.", "/workspaces/{workspaceId}"),
  get("list_projects", "Page through your projects using the next starting project ID.", "/me/projects/paginated", { "start_project_id?": int(), "per_page?": limit, "since?": since }),
  get("get_project", "Read details for a workspace project.", "/workspaces/{workspaceId}/projects/{projectId}"),
  get("list_clients", "Find workspace clients by name or status.", "/workspaces/{workspaceId}/clients", { "name?": name, "status?": choice("active", "archived", "both") }),
  get("get_client", "Read details for a client.", "/workspaces/{workspaceId}/clients/{clientId}"),
  get("list_tags", "Search workspace tags by name.", "/workspaces/{workspaceId}/tags", togglPage),
  get("list_tasks", "Filter workspace tasks by name, project ID (pid) or active status.", "/workspaces/{workspaceId}/tasks",
    { ...togglPage, "pid?": int(), "active?": bool, "since?": since }),
  get("get_task", "Inspect task status and estimates in a project.", "/workspaces/{workspaceId}/projects/{projectId}/tasks/{taskId}"),
  get("list_time_entries", "Review recent entries or supply a date range.", "/me/time_entries",
    { "range?": object({ start_date: date, end_date: date }) }, ({ range }) => range ?? {}),
  get("get_time_entry", "Read one of your time entries by ID.", "/me/time_entries/{entryId}"),
  get("get_current_timer", "Check your running time entry before starting or stopping a timer.", "/me/time_entries/current"),
  write("log_time", "Record a finished entry with its duration in seconds.", "POST", "/workspaces/{workspaceId}/time_entries",
    { ...togglEntry, duration: int(1, 604800) }, togglBody),
  write("start_timer", "Start a timer at the specified UTC time. Check your current timer first.", "POST", "/workspaces/{workspaceId}/time_entries",
    togglEntry, args => ({ ...togglBody(args), duration: -1 })),
  write("stop_timer", "Stop a running time entry by ID.", "PATCH", "/workspaces/{workspaceId}/time_entries/{entryId}/stop", {}, noBody),
  write("create_task", "Create a task in a project with an optional estimate in seconds.", "POST", "/workspaces/{workspaceId}/projects/{projectId}/tasks",
    { name, "estimated_seconds?": int(1, 31536000) }),
  write("create_tag", "Add a time-tracking tag to the workspace.", "POST", "/workspaces/{workspaceId}/tags", { name }),
  write("create_client", "Create a workspace client record.", "POST", "/workspaces/{workspaceId}/clients", { name, "notes?": notes }),
]);

const meisterPage = { "page?": page, "items?": limit };
const meisterFilters = { ...meisterPage, "assigned_to_me?": bool, "focused_by_me?": bool, "status?": choice("open", "completed", "completed_archived") };
const meisterTask = { name, "notes?": notes, "due?": date };
const meistertask = service({
  id: "meistertask", name: "MeisterTask", category, base: "https://www.meistertask.com/api",
  url: "https://developers.meistertask.com/reference/authentication", verify: "/persons/me",
  help: "Use a personal or OAuth access token with userinfo.profile, userinfo.email and meistertask. Your project role controls visibility, commenting and editing.",
  description: "Browse projects, sections, tasks and discussions. Create, assign, move or complete work and post comments with approval.",
}, [
  get("list_projects", "List active or archived projects.", "/projects", { ...meisterPage, "status?": choice("active", "archived", "all") }),
  get("get_project", "Read project details by ID.", "/projects/{projectId}"),
  get("list_project_members", "Find project members and assignee IDs.", "/projects/{projectId}/persons"),
  get("list_project_tags", "Look up project labels for tagging tasks.", "/projects/{projectId}/labels"),
  get("list_sections", "Find sections and their parent project IDs.", "/sections", { ...meisterPage, "status?": choice("active", "all") }),
  get("get_section", "Inspect a section before creating or moving tasks.", "/sections/{sectionId}"),
  get("list_tasks", "Find tasks by status, focus or assignment to you.", "/tasks", meisterFilters),
  get("list_project_tasks", "Filter tasks in a project.", "/projects/{projectId}/tasks", meisterFilters),
  get("list_section_tasks", "Filter tasks in a specific section.", "/sections/{sectionId}/tasks", meisterFilters),
  get("get_task", "Inspect a task's notes, due date, assignee and status.", "/tasks/{taskId}"),
  get("list_subtasks", "List subtasks of a parent task.", "/tasks/{taskId}/subtasks", meisterPage),
  get("list_comments", "Read comments on a task.", "/tasks/{taskId}/comments", meisterPage),
  get("list_checklists", "Browse checklists attached to a task.", "/tasks/{taskId}/checklists", meisterPage),
  write("create_task", "Create a task in a section with optional project labels.", "POST", "/sections/{sectionId}/tasks",
    { ...meisterTask, "assigned_to_id?": id, "label_ids?": list(int(), 20) }),
  write("create_subtask", "Add a subtask under a parent task in its section.", "POST", "/tasks/{taskId}/subtasks", { ...meisterTask, "assigned_to_id?": int() }),
  write("update_task", "Set a task's name and optionally change its notes or due date.", "PUT", "/tasks/{taskId}", meisterTask),
  write("assign_task", "Assign a task to a project member.", "PUT", "/tasks/{taskId}", { assigned_to_id: int() }),
  write("move_task", "Move a task to a destination section.", "PUT", "/tasks/{taskId}", { section_id: int() }),
  write("set_task_completed", "Complete or reopen a task.", "PUT", "/tasks/{taskId}", { completed: bool }, ({ completed }) => ({ status: completed ? 2 : 1 })),
  write("add_comment", "Comment on a task.", "POST", "/tasks/{taskId}/comments", { text: comment }),
]);

export default [asana, clickup, monday, linear, trello, shortcut, wrike, clockify, ticktick, toggl, meistertask];
