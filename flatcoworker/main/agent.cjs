'use strict';

const { Message } = require('./gateway.cjs');
const Kilo = require('../out/app/kilo.cjs');

// Scope the model to the single folder chosen in the native picker. All tool
// input is untrusted. Ask for a new grant on every call, including reads.
function localTools(folder, mode, approve, progress, signal, checkpoint) {
  const tools = Object.create(null);
  if (!folder || !['plan', 'agent'].includes(mode)) return tools;
  const versions = new Map();
  function add(name, description, fields, run) {
    const schema = { type: 'object', additionalProperties: false, required: Object.keys(fields),
      properties: Object.fromEntries(Object.entries(fields).map(([key, label]) => [key, { type: 'string', description: label }])) };
    tools[name] = Kilo.tool(description, schema, async args => {
      signal.throwIfAborted();
      const target = args?.path ?? args?.query;
      if (Object.keys(fields).some(key => typeof args?.[key] !== 'string') ||
          Object.keys(args).some(key => !Object.hasOwn(fields, key)) || target.length > 900 || /[\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(target)) {
        return { type: 'error', value: 'Invalid project request. No files were changed.' };
      }
      const previous = versions.get(target);
      if (name === 'edit_file' && !previous) return { type: 'error', value: 'Read the file first in this turn before editing it.' };
      if (!await approve({ name, project: folder.name, ...args, before: name === 'edit_file' ? previous.text : undefined }, signal)) {
        progress({ name, target, outcome: 'Declined' });
        return { type: 'error', value: 'You declined this action. No further tools were run.' };
      }
      signal.throwIfAborted();
      try {
        const output = await run(args, previous);
        progress({ name, target, outcome: 'Completed' });
        return output;
      } catch (error) {
        progress({ name, target, outcome: 'Failed' });
        return { type: 'error', value: error instanceof Message ? error.message : 'Could not complete that project action.' };
      }
    });
  }
  const path = 'File path relative to the open project, with forward slashes.';
  add('list_files', 'List files and folders in the current project.', { path: 'Folder path, or an empty string for the project root.' },
    async args => JSON.stringify((await folder.list(args.path)).slice(0, 150).map(item => item.path + (item.directory ? '/' : ''))));
  add('search_files', 'Find text in project files.', { query: 'Literal text to find.' },
    async args => JSON.stringify((await folder.search(args.query)).slice(0, 60)));
  add('read_file', 'Read a UTF-8 file in the current project.', { path }, async args => {
    const file = await folder.read(args.path);
    if (file.text.length > 64000) throw new Message('File is too large to share in full. Select an excerpt in Files.');
    versions.set(args.path, file);
    return file.text;
  });
  if (mode === 'agent') {
    const fields = { path, text: 'Complete UTF-8 file contents.' };
    add('create_file', 'Propose a new file. Never replaces an existing file.', fields, async args => {
      const created = await folder.write(args.path, args.text, null);
      versions.set(args.path, created);
      return `Created ${args.path}`;
    });
    add('edit_file', 'Propose replacement of a file already read during this turn.', fields, async (args, previous) => {
      const updated = await folder.write(args.path, args.text, previous.version);
      checkpoint?.(args.path, previous.text, updated.version);
      versions.set(args.path, updated);
      return `Updated ${args.path}`;
    });
  }
  return tools;
}

module.exports = { localTools };
