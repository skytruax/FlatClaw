import { el, node } from './view.js';

// Unlike the VS Code host, the native client accepts only one turn at a time.
// Waiting messages are drafts, not history or pending requests on the server.
export function messageQueue(resume, changed) {
  let items = [], paused = false, editing;
  const toggle = el('queue-toggle');
  function render() {
    el('queue').hidden = !items.length;
    el('queue-count').textContent = `${items.length} queued${paused ? ' / Paused' : ''}`;
    toggle.textContent = paused ? 'Resume' : 'Pause';
    toggle.disabled = !!editing;
    const list = el('queue-items');
    const edit = list.querySelector('textarea');
    if (editing && edit) editing.pending = edit.value;
    list.replaceChildren();
    items.forEach((item, i) => {
      const row = node('div', 'row');
      const action = (label, fn) => {
        const button = node('button', '', label);
        button.setAttribute('aria-label', `${label} queued message ${i + 1}`);
        button.onclick = fn;
        row.append(button);
      };
      row.append(node('span', '', `${i + 1}.`));
      if (editing === item) {
        const input = node('textarea');
        input.setAttribute('aria-label', 'Edit queued message');
        input.maxLength = el('prompt').maxLength;
        input.value = item.pending ?? item.text;
        row.append(input);
        action('Save', () => {
          if (!input.value.trim()) return input.focus();
          item.text = input.value.trim();
          delete item.pending;
          editing = null;
          render();
          changed();
        });
        action('Cancel', () => { delete item.pending; editing = null; render(); });
      } else {
        const label = node('span', 'clip', item.text);
        label.title = [item.text, ...item.files.map(file => file.name)].join('\n');
        row.append(label);
        if (item.files.length) row.append(node('small', '', `${item.files.length} attached`));
        action('Edit', () => {
          if (editing) return list.querySelector('textarea').focus();
          paused = true;
          editing = item;
          render();
          list.querySelector('textarea').focus();
        });
        action('Remove', () => {
          items.splice(i, 1);
          if (!items.length) paused = false;
          render();
          changed();
        });
      }
      list.append(row);
    });
  }
  toggle.onclick = () => {
    paused = !paused;
    render();
    if (!paused) resume();
  };
  return {
    get items() { return items; },
    get ready() { return items.length > 0 && !paused; },
    restore(saved = []) {
      items = saved;
      editing = null;
      paused = !!items.length;
      render();
    },
    pause() {
      if (items.length && !paused) { paused = true; render(); }
    },
    add(item, retry = false) {
      if (retry) { paused = true; items.unshift(item); }
      else items.push(item);
      render();
    },
    take() {
      const item = items.shift();
      render();
      return item;
    },
  };
}
