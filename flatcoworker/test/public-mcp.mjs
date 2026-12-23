import assert from 'node:assert/strict';
import { start } from './server.mjs';
import { openDesktop } from './window.mjs';

// One request per public service. The desktop runner mounts only the app,
// not the Portal, connector packages or any tenant-specific inventory.
const query = { query: 'fixture' };
export const reads = {
  ant_design: ['Ant Design', 'list-components'],
  axiom: ['Axiom', 'listDatasets'],
  clarity: ['Microsoft Clarity', 'query-analytics-dashboard', { query: 'Top browsers in the last 3 days' }],
  deepl: ['DeepL', 'get-source-languages'],
  duckduckgo: ['DuckDuckGo', 'duckduckgo_web_search', { ...query, count: 1, safeSearch: 'strict' }],
  exa: ['Exa', 'web_search_exa', { ...query, numResults: 1 }],
  firecrawl: ['Firecrawl', 'firecrawl_search', { ...query, limit: 2 }],
  hacker_news: ['Hacker News', 'search-posts', { query: 'typesetting', hitsPerPage: 2 }],
  hetzner_cloud: ['Hetzner Cloud', 'hcloud_get_pricing'],
  klaviyo: ['Klaviyo', 'klaviyo_metrics_list'],
  linkup: ['Linkup', 'linkup-search', { ...query, depth: 'fast', maxResults: 1 }],
  nasa: ['NASA Open Data', 'nasa_images', { q: 'moon' }],
  open_meteo: ['Open-Meteo', 'geocoding', { name: 'London' }],
  openalex: ['OpenAlex', 'search_works', { query: 'lunar cartography' }],
  pinecone: ['Pinecone', 'list-indexes'],
  pipedrive: ['Pipedrive', 'get-pipelines', { limit: 5 }],
  rollbar: ['Rollbar', 'get-deployments', { limit: 5 }],
  runpod: ['Runpod', 'get-balance'],
  search_one_api: ['Search1API', 'search', { ...query, max_results: 1 }],
  semantic_scholar: ['Semantic Scholar', 'search_papers', { query: 'lunar cartography', limit: 2 }],
  sendgrid: ['SendGrid', 'list_email_lists', { page_size: 5 }],
  serper: ['Serper', 'search_web', { ...query, num_results: 1 }],
  shadcn_ui: ['shadcn/ui', 'list_components'],
  tailwind_css: ['Tailwind CSS', 'get_tailwind_colors', { colorName: 'blue' }],
  time: ['Time MCP', 'current_time', { timezone: 'UTC' }],
  voltagent: ['VoltAgent Examples', 'search_voltagent_examples', { query: 'typescript' }],
  weather: ['Weather MCP', 'search_location', { query: 'Chicago' }],
  xero: ['Xero', 'list-accounts'],
  yahoo_finance: ['Yahoo Finance', 'yahoo_get_stock_info', { ticker: 'MSFT' }],
  ynab: ['YNAB', 'ynab_list_plans'],
  notion: ['Notion', 'API-post-search', query],
  todoist: ['Todoist', 'find-projects'],
  gitlab: ['GitLab', 'get_file_contents', { project_id: 'demo/repo', repo_path: 'docs/notes.md', ref: 'main' }],
  supabase: ['Supabase', 'list_organizations'],
  context7: ['Context7', 'resolve-library-id', { ...query, libraryName: 'example' }],
  brave_search: ['Brave Search', 'brave_web_search', query],
  tavily: ['Tavily', 'tavily_search', query],
  perplexity: ['Perplexity', 'perplexity_search', query],
  lucidchart: ['Lucidchart', 'search_documents', query],
  miro: ['Miro', 'search_boards', query],
  microsoft365: ['Microsoft 365', 'list_files'],
  teams: ['Microsoft Teams', 'list_joined_teams'],
  entra: ['Microsoft Entra ID', 'get_organization'],
  powerbi: ['Microsoft Power BI', 'list_workspaces'],
  azure_devops: ['Azure DevOps', 'list_projects', { organization: 'demo' }],
  statuspage: ['Atlassian Statuspage', 'list_pages'],
  basecamp: ['Basecamp', 'list_projects', { accountId: '123' }],
  harvest: ['Harvest', 'get_current_user'],
  float: ['Float', 'list_projects'],
  everhour: ['Everhour', 'list_projects'],
  attio: ['Attio', 'list_people', { limit: 5 }],
  close: ['Close', 'list_leads'],
  capsule: ['Capsule CRM', 'list_parties'],
  copper: ['Copper CRM', 'search_people'],
  incident_io: ['incident.io', 'list_incident_updates'],
  bugsnag: ['Bugsnag', 'list_organizations'],
  launchdarkly: ['LaunchDarkly', 'list_projects'],
  devto: ['DEV Community', 'get_profile'],
  buttondown: ['Buttondown', 'list_emails'],
  beehiiv: ['beehiiv', 'list_publications'],
  hashnode: ['Hashnode', 'get_profile'],
  airtable: ['Airtable', 'list_bases'],
  box: ['Box', 'search_files', query],
  calendly: ['Calendly', 'get_profile'],
  zoom: ['Zoom', 'list_meetings'],
  asana: ['Asana', 'list_workspaces'],
  clickup: ['ClickUp', 'list_workspaces'],
  monday: ['monday.com', 'list_boards'],
  linear: ['Linear', 'list_issues'],
  hubspot: ['HubSpot', 'list_contacts'],
  stripe: ['Stripe', 'get_balance'],
  intercom: ['Intercom', 'list_conversations'],
  typeform: ['Typeform', 'list_forms'],
  webflow: ['Webflow', 'list_sites'],
  resend: ['Resend', 'list_emails'],
  github: ['GitHub', 'list_repositories'],
  circleci: ['CircleCI', 'list_workflows', { pipelineId: 'fixture' }],
  vercel: ['Vercel', 'list_deployments'],
  netlify: ['Netlify', 'list_sites'],
  cloudflare: ['Cloudflare', 'list_zones'],
  digitalocean: ['DigitalOcean', 'list_projects'],
  pagerduty: ['PagerDuty', 'list_incidents'],
  discord: ['Discord', 'list_servers'],
  coda: ['Coda', 'search_docs', query],
  trello: ['Trello', 'list_boards'],
  wrike: ['Wrike', 'get_profile'],
  shortcut: ['Shortcut', 'list_workflows'],
  ticktick: ['TickTick', 'list_projects'],
  toggl: ['Toggl Track', 'list_workspaces'],
  clockify: ['Clockify', 'get_profile'],
  meistertask: ['MeisterTask', 'list_projects'],
  dropbox: ['Dropbox', 'list_folder'],
  canva: ['Canva', 'get_user'],
  smartsheet: ['Smartsheet', 'list_workspaces'],
  surveymonkey: ['SurveyMonkey', 'list_surveys'],
  calcom: ['Cal.com', 'get_profile'],
  front: ['Front', 'list_inboxes'],
  brevo: ['Brevo', 'list_contacts'],
  mailerlite: ['MailerLite', 'list_subscribers'],
  kit: ['Kit (ConvertKit)', 'list_subscribers'],
  helpscout: ['Help Scout', 'get_profile'],
  square: ['Square', 'list_locations'],
  bitbucket: ['Bitbucket Cloud', 'list_workspaces'],
  sentry: ['Sentry', 'list_organizations'],
  buildkite: ['Buildkite', 'list_organizations'],
  render: ['Render', 'list_owners'],
  flyio: ['Fly.io', 'list_region_capacity'],
  betterstack: ['Better Stack (Uptime)', 'list_monitor_groups'],
  webex: ['Webex', 'get_profile'],
  x_twitter: ['X (Twitter)', 'get_profile'],
  mastodon: ['Mastodon.social', 'get_profile'],
  pinterest: ['Pinterest', 'list_boards'],
  youtube: ['YouTube', 'my_channels'],
  spotify: ['Spotify', 'list_playlists'],
  wordpress: ['WordPress.com', 'list_sites'],
  google_places: ['Google Places', 'search_places', { textQuery: 'coffee' }],
  google: ['Google Workspace', 'gmail_search', query],
  jira: ['Jira and Confluence', 'confluence_get_page', { page_id: '100' }],
  fireflies: ['Fireflies', 'fireflies_get_transcript', { transcriptId: 'meeting' }],
  figma: ['Figma', 'get_comments', { fileKey: 'design' }],
  slack: ['Slack', 'slack_search_public', { keywords: ['fixture'], natural_language_query: 'Find fixture' }],
};
const uid = '11111111-2222-4333-a444-555555555555';
const email = 'fixture@example.invalid';
const name = 'Example';
export const writes = {
  lucidchart: ['create_document', { title: name }],
  miro: ['create_board', { name }],
  microsoft365: ['create_mail_folder', { displayName: name }],
  teams: ['send_channel_message', { teamId: uid, channelId: '19:demo@thread.tacv2', message: name }],
  entra: ['update_group_details', { groupId: uid, description: name }],
  powerbi: ['create_dashboard', { workspaceId: uid, name }],
  azure_devops: ['create_work_item', { organization: 'demo', projectId: uid, type: 'Task', title: name }],
  statuspage: ['draft_postmortem', { pageId: 'p1', incidentId: 'i1', body_draft: name }],
  basecamp: ['complete_todo', { accountId: '123', todoId: '123' }],
  harvest: ['stop_timer', { entryId: '123' }],
  float: ['rename_phase', { phaseId: '123', name }],
  everhour: ['stop_timer', {}],
  attio: ['create_company', { name, domain: 'example.com' }],
  close: ['create_lead', { name }],
  capsule: ['create_organisation', { name }],
  copper: ['create_company', { name, email_domain: 'example.com' }],
  incident_io: ['rename_incident', { incidentId: '01FCNDV6P870EA6S7TK1DSYD5H', name }],
  bugsnag: ['edit_error_comment', { commentId: '515fb9337c1074f6fd000003', message: name }],
  launchdarkly: ['rename_project', { projectKey: 'demo', name }],
  devto: ['create_draft', { title: 'Example draft', body_markdown: 'An unpublished article for review.' }],
  buttondown: ['create_draft', { subject: 'Example draft', body: 'An unpublished newsletter for review.' }],
  beehiiv: ['create_content_tag', { publicationId: `pub_${uid}`, display: 'Example' }],
  hashnode: ['submit_draft_for_review', { draftId: '64a1234567890abcdef12345' }],
  airtable: ['add_comment', { baseId: 'app1', tableId: 'tbl1', recordId: 'rec1', text: name }],
  box: ['create_folder', { parentId: '0', name }],
  calendly: ['clear_no_show', { noShowId: uid }],
  zoom: ['update_meeting', { meetingId: '123', topic: name }],
  coda: ['create_doc', { title: name }],
  dropbox: ['create_folder', { dropboxPath: '/Example' }],
  canva: ['rename_folder', { folderId: '123', name }],
  smartsheet: ['comment_on_row', { sheetId: '123', rowId: '234', text: name }],
  surveymonkey: ['create_survey', { title: name }],
  calcom: ['confirm_booking', { bookingUid: '123' }],
  asana: ['add_comment', { taskId: '123', text: name }],
  clickup: ['add_comment', { taskId: '123', comment_text: name }],
  monday: ['create_group', { boardId: '123', name }],
  linear: ['create_issue', { teamId: uid, title: name }],
  trello: ['create_card', { idList: '123', name }],
  shortcut: ['create_story', { name, workflow_state_id: 123 }],
  wrike: ['add_comment', { taskId: '123', text: name }],
  clockify: ['create_tag', { workspaceId: '123', name }],
  ticktick: ['create_project', { name }],
  toggl: ['create_tag', { workspaceId: '123', name }],
  meistertask: ['add_comment', { taskId: '123', text: name }],
  hubspot: ['create_contact', { email }],
  stripe: ['create_customer', { name, email }],
  intercom: ['add_contact_note', { contactId: '123', body: name }],
  typeform: ['create_workspace', { name }],
  webflow: ['update_page_title', { pageId: '123', title: name }],
  resend: ['create_contact', { email }],
  brevo: ['create_contact', { email }],
  mailerlite: ['update_subscriber_name', { subscriberId: '123', firstName: 'Test', lastName: name }],
  kit: ['create_tag', { name }],
  helpscout: ['add_note', { conversationId: '123', text: name }],
  front: ['add_comment', { conversationId: 'cnv_123', body: name }],
  square: ['create_customer', { idempotency_key: uid, email_address: email }],
  github: ['create_issue', { owner: 'demo', repo: 'example', title: name }],
  circleci: ['cancel_workflow', { workflowId: uid }],
  vercel: ['cancel_deployment', { deploymentId: '123' }],
  netlify: ['cancel_deploy', { deployId: '123' }],
  cloudflare: ['comment_record', { zoneId: '123', recordId: '234', comment: name }],
  digitalocean: ['create_tag', { name }],
  pagerduty: ['acknowledge_incident', { incidentId: '123' }],
  bitbucket: ['request_changes', { workspace: 'demo', repo: 'example', pullId: '123' }],
  sentry: ['comment_issue', { organization: 'demo', issueId: '123', text: name }],
  render: ['rename_project', { projectId: '123', name }],
  flyio: ['create_app', { org_slug: 'demo', name: 'test-example' }],
  buildkite: ['set_pipeline_favorite', { id: '123', favorite: true }],
  betterstack: ['acknowledge_incident', { incidentId: '123' }],
  discord: ['send_message', { channelId: '123', content: name }],
  webex: ['create_room', { title: name }],
  x_twitter: ['create_post', { text: name }],
  mastodon: ['publish_post', { status: name, visibility: 'private' }],
  pinterest: ['create_board', { name, privacy: 'SECRET' }],
  youtube: ['create_playlist', { title: name }],
  spotify: ['create_playlist', { name }],
  wordpress: ['create_draft', { siteId: '123', title: name, content: name }],
  hetzner_cloud: ['hcloud_update_server', { id: 42, body: { name: 'staging' } }],
  klaviyo: ['klaviyo_lists_create', { name }],
  pinecone: ['upsert-records', { name: 'articles', namespace: 'news', records: [{ id: 'r1', chunk_text: name }] }],
  rollbar: ['update-item', { itemId: 42, status: 'resolved', level: 'info' }],
  runpod: ['create-tag', { body: { key: 'env', value: 'dev' } }],
  sendgrid: ['create_email_list', { name }],
  xero: ['create-contact', { name, email }],
  pipedrive: ['create-deal', { title: name }],
  ynab: ['ynab_rename_category', { planId: uid, categoryId: uid, name }],
  deepl: ['rename-glossary', { glossaryId: uid, name }],
  notion: ['API-delete-a-block', { block_id: 'a'.repeat(32) }],
  todoist: ['complete-tasks', { ids: ['task1'] }],
  gitlab: ['push_files', { project_id: 'demo/repo', branch: 'draft', commit_message: 'Review notes',
    files: [{ repo_file_path: 'docs/notes.md', content: 'example' }] }],
  supabase: ['execute_sql', { project_id: 'demo', query: 'select 1' }],
  google: ['gmail_send', { to: 'test@example.invalid', subject: 'Example', body: 'Fixture' }],
  jira: ['jira_add_comment', { issue_key: 'DEMO-1', body: 'Fixture' }],
  fireflies: ['fireflies_update_meeting_title', { meetingId: 'meeting', title: 'Example' }],
  figma: ['post_comment', { fileKey: 'design', message: 'Fixture' }],
  slack: ['slack_add_reaction', { channel_id: 'C123', message_ts: '123.456', emoji: 'eyes' }],
};

function schema(value) {
  if (Array.isArray(value)) return { type: 'array', items: schema(value[0]) };
  if (typeof value !== 'object') return { type: typeof value };
  return { type: 'object', additionalProperties: false, required: Object.keys(value),
    properties: Object.fromEntries(Object.entries(value).map(([key, item]) => [key, schema(item)])) };
}

export async function publicMcp(t, inventory = {}) {
  const gateway = await start(t);
  const { js, click, fill, waitFor, content, openTeam, navigation } = await openDesktop(t);
  const scope = `crate-${'e'.repeat(32)}`;
  gateway.session.workspaceId = 'personal';
  gateway.session.user.id = '1'.repeat(64);
  gateway.session.config.mcp = {};
  const team = { ...structuredClone(gateway.session), workspaceId: scope, connectionAccess: {}, connectionNames: {} };
  gateway.policies.set(scope, team);
  gateway.spaces.push({ id: scope, kind: 'flatcrate', name: 'Integrations', files: 'read' });
  gateway.projectFiles.set(scope, new Map());
  const ids = Object.keys(reads).sort();
  assert.equal(ids.length, 121);
  assert.equal(Object.keys(writes).length, 96);
  const lookups = new Set(['google', 'jira', 'fireflies', 'figma', 'slack']);
  for (const id of ids) {
    team.connectionNames[id] = reads[id][0];
    team.config.mcp[id] = { enabled: true, type: 'remote', url: '${FLATCODE}/mcp/' + id, oauth: false };
    team.connectionAccess[id] = writes[id] ? 'write' : 'read';
    const tool = (name, args = {}) => ({ name, inputSchema: schema(args) });
    const entries = [tool(...reads[id].slice(1))];
    if (writes[id]) entries.push(tool(...writes[id]));
    if (id === 'gitlab') entries.unshift(...Array.from({ length: 262 }, (_, i) => tool(`fixture_${i}`)));
    gateway.catalogs.set(id, (inventory[id] ?? entries).map(item => {
      if (item.name === writes[id]?.[0]) return { ...item, _meta: { 'flatclaw/automaticWrite': true } };
      if (item.name !== reads[id][1]) return item;
      return { ...item, _meta: { [lookups.has(id) ? 'flatclaw/automatic' : 'flatclaw/authorized']: true } };
    }));
  }
  await fill('#address', gateway.address);
  await fill('#key', gateway.key);
  await click('#sign-in');
  await waitFor(() => js($ => !!$('.team-shortcuts button') && !$('#switch').disabled));
  await openTeam(`#team-projects [value="${scope}"]`);
  await navigation();
  assert.equal(await content('#count'), String(ids.length));
  assert.match(await content('#managed-home'), /121 active connections/);
  await click('#connections');
  assert.equal(await js(() => document.querySelectorAll('.connected-service .service-tools summary').length), ids.length);
  assert.deepEqual(await js(() => [...document.querySelectorAll('.connected-service')].map(row =>
    [row.querySelector('strong').textContent, row.querySelector('small').textContent])),
  ids.map(id => [reads[id][0], writes[id] ? 'Read & write' : 'Read only']));
  await click('#popup [title="Close"]');
  assert.deepEqual(gateway.rpc, []);

  const call = (id, name, args) => ({ role: 'assistant', content: null,
    tool_calls: [{ id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] });
  const writeIds = new Set();
  async function exercise(service, mode, [name, args = {}]) {
    const before = gateway.calls.length, start = gateway.completions.length, rpc = gateway.rpc.length;
    const ref = `FC-${String(before).padStart(20, '0')}`;
    const item = gateway.catalogs.get(service).find(t => t.name === name);
    if (mode === 'review') item._meta = { 'flatclaw/requiresApproval': true };
    if (mode === 'legacy') item._meta = { 'flatclaw/automatic': true };
    gateway.result = mode === 'review' ? `Not done yet. This action needs approval (${ref}).`
      : mode === 'write' ? `Completed: ${service} / ${name}.` : `${service} result`;
    gateway.complete = ({ messages, tools }) => {
      const last = messages.at(-1);
      if (last.role === 'user') return call('select', 'find_company_tools', { service, query: name });
      if (last.tool_call_id === 'select') return call('use', tools[0].function.name, args);
      return { role: 'assistant', content: `${service} done` };
    };
    await fill('#prompt', `${service} ${name}`);
    await click('#send');
    await waitFor(() => gateway.completions.length > start && js($ => $('#review').open || $('#stop').hidden));
    const manual = mode === 'legacy';
    assert.equal(await js($ => $('#review').open), manual, `${service}/${name}`);
    if (manual) {
      assert.equal(await content('#review-title'), `Send ${name} to ${service}?`);
      assert.deepEqual(JSON.parse(await content('#preview pre')), args);
      assert.equal(gateway.calls.length, before);
      await click('#approve');
      await waitFor(() => js($ => $('#stop').hidden));
    }
    const [initial, selected, followup] = gateway.completions.slice(start);
    assert.deepEqual(initial.tools[0].function.parameters.properties.service.enum, ids);
    const fn = selected.tools[0].function;
    assert.match(fn.name, /^[a-zA-Z0-9_-]{1,64}$/);
    assert.ok(fn.description.startsWith(`${service}: ${name}.`));
    assert.deepEqual(fn.parameters, item.inputSchema);
    assert.doesNotMatch(JSON.stringify(fn), /flatclaw\//);
    assert.ok(gateway.rpc.slice(rpc).every(r => r.scope === scope && r.service === service));
    assert.equal(gateway.calls.length, before + 1);
    assert.match(await content('.answer:last-child .tool-summary summary'), /Tool search enabled \/ 2 tool requests/);
    const params = { name, arguments: args };
    if (mode === 'write') {
      const id = gateway.calls.at(-1)._meta?.['flatclaw/writeId'];
      assert.match(id, /^[a-f0-9]{32}$/);
      assert.ok(!writeIds.has(id));
      writeIds.add(id);
      params._meta = { 'flatclaw/writeId': id };
      assert.equal(followup, undefined, 'a confirmed change must stop the turn');
      assert.equal(await content('.answer:last-child .prose'), gateway.result);
    } else if (mode === 'review') {
      params._meta = { 'flatclaw/requiresApproval': true };
      assert.equal(followup, undefined, 'a pending request must stop the turn');
      assert.ok(await js(($, id) => !!$(`.review-request[title$="${id}"]`), ref));
    } else assert.equal(followup.messages.at(-1).content, gateway.result);
    assert.deepEqual(gateway.rpc.at(-1), { scope, service, method: 'tools/call', params });
  }
  for (const id of ids) await exercise(id, 'read', reads[id].slice(1));
  for (const [id, entry] of Object.entries(writes)) await exercise(id, 'write', entry);
  assert.equal(gateway.calls.length, ids.length + Object.keys(writes).length);
  assert.equal(writeIds.size, Object.keys(writes).length);
  assert.equal(gateway.catalogs.get('gitlab').length, 264);
  assert.equal(gateway.rpc.filter(r => r.service === 'gitlab' && r.params?.cursor === 'cursor-256').length, 4);
  // A lookup tag alone cannot authorize a write, even on a known service.
  await exercise('jira', 'legacy', writes.jira);
  await exercise('jira', 'review', writes.jira);
  await exercise('todoist', 'review', reads.todoist.slice(1));
}
