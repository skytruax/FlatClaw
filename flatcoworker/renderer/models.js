import { Check, RefreshCw, Star } from 'lucide';
import { el, icon, node } from './view.js';

export function modelPicker(session, library, call, button, select) {
  const body = el('panel-body');
  const personal = session.direct;
  const input = node('input', 'field');
  input.placeholder = personal ? 'Search or enter a model ID' : 'Search assigned models';
  input.setAttribute('aria-label', input.placeholder);
  input.autocomplete = 'off';
  input.spellcheck = false;
  const row = node('div', 'row');
  const list = node('div', 'model-list');
  const status = node('p', 'hint');
  status.setAttribute('role', 'status');
  row.append(input);
  body.append(node('p', 'hint', personal
    ? `Your next message shares recent conversation context with the selected model on ${session.company}.`
    : `Changing models keeps this project, conversation, draft and attachments. When you send, the selected model receives recent messages and the files you attach. Only models assigned by ${session.company} are listed.`), row, status, list);

  let use, saving = false;
  if (personal) {
    use = button('Use ID', () => select(input.value.trim()), 'primary');
    row.append(use);
    const load = button('Load provider models', async () => {
      load.disabled = true;
      status.textContent = 'Checking available models...';
      try {
        const models = await call('models');
        if (!load.isConnected) return;
        session.models = models;
        status.textContent = models.length > 1 ? '' : 'No additional models returned. You can enter an ID.';
        load.replaceChildren(icon(RefreshCw), 'Refresh models');
        render();
      } catch (error) {
        status.textContent = `${error.message} You can still enter a model ID.`;
      } finally { load.disabled = false; }
    }, 'load-models');
    load.prepend(icon(RefreshCw));
    body.append(load);
  }

  function render() {
    const query = input.value.trim().toLowerCase();
    if (use) use.disabled = !query;
    const seen = new Set();
    list.replaceChildren();
    function group(title, models) {
      const rows = [];
      for (const { id, name = id, tools, images } of models) {
        if (seen.has(id) || !(name.toLowerCase().includes(query) || id.toLowerCase().includes(query))) continue;
        seen.add(id);
        const item = node('div', 'row model-row');
        const choice = button('', () => select(id), 'model-choice');
        choice.value = id;
        choice.setAttribute('aria-current', String(id === session.model));
        const label = node('span', 'model-label');
        label.append(node('span', '', name));
        if (!personal) label.append(node('small', '', [id, tools && 'Tools', images && 'Images'].filter(Boolean).join(' / ')));
        choice.append(label);
        if (id === session.model) choice.append(icon(Check));
        item.append(choice);
        if (personal) {
          const favorite = button('', async () => {
            if (saving) return;
            saving = true;
            try {
              library.favorites = await call('favorite', id);
              render();
              const replacement = [...list.querySelectorAll('.model-choice')].find(entry => entry.value === id);
              (replacement?.nextElementSibling || input).focus();
            } finally { saving = false; }
          }, 'favorite');
          favorite.title = `Favorite ${id}`;
          favorite.setAttribute('aria-pressed', String(library.favorites.includes(id)));
          favorite.append(icon(Star));
          item.append(favorite);
        }
        rows.push(item);
      }
      if (rows.length) list.append(node('h3', '', title), ...rows);
    }
    if (personal) {
      group('Favorites', library.favorites.map(id => ({ id })));
      group('Recently used', library.recentModels.map(id => ({ id })));
    }
    if (personal) group('Provider models', session.models);
    else {
      for (const [source, label] of [
        ['synthetic', 'Synthetic passthrough'],
        ['sglang', 'Private SGLang endpoint'],
        ['primary', 'SGLang or compatible endpoint'],
        [undefined, 'Assigned models'],
      ]) group(label, session.models.filter(model => model.source === source));
    }
    if (!seen.size) list.append(node('p', 'hint', personal ? 'No match. Choose Use ID to try this exact model.' : 'No assigned models match.'));
  }
  input.oninput = render;
  input.onkeydown = event => {
    if (event.isComposing) return;
    const first = list.querySelector('.model-choice');
    if (event.key === 'ArrowDown') { event.preventDefault(); first?.focus(); }
    if (event.key === 'Enter') {
      event.preventDefault();
      const exact = [...list.querySelectorAll('.model-choice')].find(entry => entry.value === input.value.trim());
      (exact || first || use)?.click();
    }
  };
  list.onkeydown = event => {
    if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
    event.preventDefault();
    const entries = [input, ...list.querySelectorAll('.model-choice')];
    const index = entries.indexOf(event.target.closest('.model-row').firstElementChild);
    entries[index + (event.key === 'ArrowUp' ? -1 : 1)]?.focus();
  };
  render();
  input.focus();
}
