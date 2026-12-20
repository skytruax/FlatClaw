'use strict';

const { app } = require('electron');
const choose = require('./setup-window.cjs');

choose(process.cwd()).then(async choice => {
  if (choice) await (await import('./launch.mjs')).desktop(choice.home, choice.gateway);
  app.quit();
}).catch(() => app.exit(1));
