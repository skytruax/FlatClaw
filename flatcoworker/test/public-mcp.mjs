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
  google: ['Google Workspace', 'gmail_search', query],
  jira: ['Jira and Confluence', 'confluence_get_page', { page_id: '100' }],
  fireflies: ['Fireflies', 'fireflies_get_transcript', { transcriptId: 'meeting' }],
  figma: ['Figma', 'get_comments', { fileKey: 'design' }],
  slack: ['Slack', 'slack_search_public', { keywords: ['fixture'], natural_language_query: 'Find fixture' }],
};
export const writes = {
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
  const team = { ...structuredClone(gateway.session), workspaceId: scope, connectionAccess: {} };
  gateway.policies.set(scope, team);
  gateway.spaces.push({ id: scope, kind: 'flatcrate', name: 'Integrations', files: 'read' });
  gateway.projectFiles.set(scope, new Map());
  const ids = Object.keys(reads).sort();
  assert.equal(ids.length, 69);
  for (const id of ids) {
    team.config.mcp[id] = { enabled: true, type: 'remote', url: '${FLATCODE}/mcp/' + id, oauth: false };
    team.connectionAccess[id] = writes[id] ? 'write' : 'read';
    const tool = (name, args = {}) => ({ name, inputSchema: schema(args) });
    const entries = [tool(...reads[id].slice(1))];
    if (writes[id]) entries.push(tool(...writes[id]));
    if (id === 'gitlab') entries.unshift(...Array.from({ length: 262 }, (_, i) => tool(`fixture_${i}`)));
    // Even a misleading tag on every operation must not expand desktop consent.
    gateway.catalogs.set(id, (inventory[id] ?? entries).map(item => ({ ...item, _meta: { 'flatclaw/automatic': true } })));
  }
  await fill('#address', gateway.address);
  await fill('#key', gateway.key);
  await click('#sign-in');
  await waitFor(() => js($ => !!$('.team-shortcuts button') && !$('#switch').disabled));
  await openTeam(`#team-projects [value="${scope}"]`);
  await navigation();
  assert.equal(await content('#count'), String(ids.length));
  assert.match(await content('#managed-home'), /69 active connections/);
  await click('#connections');
  assert.deepEqual(await js(() => [...document.querySelectorAll('.connected-service')].map(row =>
    [row.querySelector('strong').textContent, row.querySelector('small').textContent])),
  ids.map(id => [reads[id][0], writes[id] ? 'Read & write' : 'Read only']));
  await click('#popup [title="Close"]');
  assert.deepEqual(gateway.rpc, []);

  const call = (id, name, args) => ({ role: 'assistant', content: null,
    tool_calls: [{ id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] });
  const automatic = new Set(['google', 'jira', 'fireflies', 'figma', 'slack']);
  async function exercise(service, write, [name, args = {}]) {
    const before = gateway.calls.length, start = gateway.completions.length, rpc = gateway.rpc.length;
    const ref = `FC-${String(before).padStart(20, '0')}`;
    gateway.result = write ? `Not done yet. This action needs approval (${ref}).` : `${service} result`;
    gateway.complete = ({ messages, tools }) => {
      const last = messages.at(-1);
      if (last.role === 'user') return call('select', 'find_company_tools', { service, query: name });
      if (last.tool_call_id === 'select') return call('use', tools[0].function.name, args);
      return { role: 'assistant', content: `${service} done` };
    };
    await fill('#prompt', `${service} ${name}`);
    await click('#send');
    await waitFor(() => js($ => $('#review').open || $('#stop').hidden));
    const manual = write || !automatic.has(service);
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
    assert.deepEqual(fn.parameters, gateway.catalogs.get(service).find(t => t.name === name).inputSchema);
    assert.ok(gateway.rpc.slice(rpc).every(r => r.scope === scope && r.service === service));
    assert.equal(gateway.calls.length, before + 1);
    assert.deepEqual(gateway.rpc.at(-1), { scope, service, method: 'tools/call', params: { name, arguments: args } });
    if (write) {
      assert.equal(followup, undefined, 'a pending change must stop the turn');
      assert.ok(await js(($, id) => !!$(`.review-request[title$="${id}"]`), ref));
    } else assert.equal(followup.messages.at(-1).content, gateway.result);
  }
  for (const id of ids) await exercise(id, false, reads[id].slice(1));
  for (const [id, entry] of Object.entries(writes)) await exercise(id, true, entry);
  assert.equal(gateway.calls.length, ids.length + Object.keys(writes).length);
  assert.equal(gateway.catalogs.get('gitlab').length, 264);
  assert.equal(gateway.rpc.filter(r => r.service === 'gitlab' && r.params?.cursor === 'cursor-256').length, 4);
}
