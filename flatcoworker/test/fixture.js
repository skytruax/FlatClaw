import { showSession, showSpaces, showFiles, el } from '../renderer/view.js';
import { showComparison } from '../renderer/tasks.js';

showSession({
  user: 'Demo User', company: 'Example Company', services: ['google', 'jira', 'office'],
  models: [{ id: 'ergo', name: 'Amazon Ergo' }], model: 'ergo',
});
const spaces = [{ id: 'estimates', name: 'Estimating' }, { id: 'personal', name: 'My files' }];
showSpaces(spaces, spaces[0]);
const files = ['Drawings', 'Site photos', 'Bid A.csv', 'Bid B.csv', 'Finish schedule.pdf', 'Scope notes.txt', 'Site plan.pdf', 'Takeoff.csv']
  .map((name, i) => ({ path: name, name, directory: i < 2 }));
showFiles('', files, new Map());
el('title').textContent = 'Oak Hall bid comparison';
showComparison();
