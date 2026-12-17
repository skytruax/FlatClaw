import { Columns2, FileSearch, Mail, createElement } from 'lucide';
import { answer, el, node, question, showFiles, showSpaces } from './view.js';

const files = [
  ['Bid A.csv', 'Base price: $186,200\nSite cleanup: excluded\nEquipment rental: not specified'],
  ['Bid B.csv', 'Base price: $194,600\nSite cleanup: included\nEquipment rental: included'],
  ['Bid A revised.csv', 'Base price: $186,200\nSite cleanup: $5,600\nEquipment rental: $3,400\nTotal: $195,200'],
  ['Scope notes.txt', 'Oak Hall requires site cleanup and equipment rental. Compare prices for the same scope.'],
].map(([name, text]) => ({ name, path: name, text }));

const tasks = [
  {
    label: 'Compare bids', icon: Columns2, hint: 'Check prices, exclusions and missing costs',
    draft: 'Compare the attached bids line by line in a table. What does each bidder include, exclude or leave unclear? List the costs to confirm before we decide.',
    attachments: [files[0], files[1]],
    question: 'Compare the two bids for Oak Hall. What should I check before we pick one?',
    answer: `**Bid A is $8,400 lower**, but two items could change the comparison.

| Oak Hall | Bid A | Bid B |
| --- | --- | --- |
| Base price | **$186,200** | **$194,600** |
| Site cleanup | Excluded | Included |
| Equipment rental | Not specified | Included |

**Before you decide:** Ask the first bidder to price cleanup and confirm the rental cost. If those come to more than $8,400, Bid B is the better deal.`,
  },
  {
    label: 'Draft a follow-up', icon: Mail, hint: 'Ask a supplier to clarify the scope',
    draft: 'Draft a short note asking the supplier to clarify missing costs and confirm what the quote covers. Refer to the attached documents. Leave it here for review without sending it.',
    attachments: [files[0], files[3]],
    question: 'Draft a note asking the first bidder about cleanup and rental costs.',
    answer: `**Subject: Oak Hall quote clarification**

Thank you for quoting $186,200 for Oak Hall. Could you price site cleanup separately and confirm whether the base price includes equipment rental? If rental is extra, please list that cost too.

Please send a revised total covering both items so we can compare the same scope.`,
  },
  {
    label: 'Review changes', icon: FileSearch, hint: 'Compare a revision with the original',
    draft: 'Compare the attached original and revised documents. Cite the files for each change in cost, scope or schedule. Flag open questions and suggest next steps for the team.',
    attachments: [files[0], files[2], files[1]],
    question: 'The first bidder sent a revision. What changed, and which bid costs less now?',
    answer: `**Bid B now costs $600 less.** The first bidder added $9,000 to cover both missing items.

| Bid A | Original | Revised |
| --- | --- | --- |
| Site cleanup | Excluded | $5,600 |
| Equipment rental | Not specified | $3,400 |
| Total | $186,200 | **$195,200** |

Bid B includes both items for **$194,600**. Check the delivery dates and terms before awarding the work.`,
  },
];

export function showComparison() {
  showTask(tasks[0]);
}

function showTask(task) {
  el('thread').replaceChildren();
  question(task.question, task.attachments);
  answer(task.answer, '10:24 AM');
  el('messages').scrollTop = 0;
  for (const [i, button] of [...el('examples').children].entries()) {
    button.setAttribute('aria-pressed', String(tasks[i] === task));
  }
}

export function setupTasks(ask, resetChat) {
  for (const task of tasks) {
    const starter = node('button', 'outlined');
    const text = node('span', 'stack');
    text.append(node('b', '', task.label), node('small', '', task.hint));
    starter.append(createElement(task.icon, { 'aria-hidden': true }), text);
    starter.onclick = async () => {
      const prompt = el('prompt');
      if (prompt.value.trim() && !await ask('Replace this draft?', 'Your attached files will stay selected.', 'Replace draft')) return;
      prompt.value = task.draft;
      prompt.focus();
    };
    el('starters').append(starter);
    const step = node('button', 'outlined', task.label);
    step.onclick = () => showTask(task);
    el('examples').append(step);
  }

  // Keep sample data in the renderer. Never create a session or connect a file handler.
  el('example').onclick = () => {
    el('key').value = '';
    el('welcome').hidden = true;
    el('desk').classList.add('sample');
    el('desk').hidden = false;
    el('sidebar').hidden = false;
    el('title').textContent = 'Oak Hall bid comparison';
    const workspace = { id: 'sample', name: 'Estimating' };
    showSpaces([workspace], workspace);
    el('space').disabled = true;
    el('space-kind').textContent = 'Offline example';
    showFiles('', files, new Map(), file => ask(file.name, file.text));
    showComparison();
    el('examples').firstElementChild.focus();
  };
  el('leave-example').onclick = () => {
    el('desk').hidden = true;
    el('desk').classList.remove('sample');
    el('space').disabled = false;
    el('files').replaceChildren();
    el('sidebar').hidden = false;
    resetChat();
    el('welcome').hidden = false;
    el('example').focus();
  };
}
