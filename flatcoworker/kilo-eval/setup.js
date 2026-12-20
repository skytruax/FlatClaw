'use strict';
const form = document.querySelector('form');
const address = document.querySelector('#address');
const token = document.querySelector('#token');
const statusLine = document.querySelector('[role=status]');
const controls = document.querySelectorAll('input,button');
address.addEventListener('input', () => { token.value = ''; });
async function choose(managed) {
  if (token.disabled) return;
  for (const control of controls) control.disabled = true;
  statusLine.textContent = managed ? 'Checking access...' : 'Opening AI Providers...';
  const pending = managed ? window.flatcoworker.connect(address.value, token.value) : window.flatcoworker.providers();
  token.value = '';
  try {
    if (await pending) return;
    statusLine.textContent = 'Check the Gateway address and token, then try again.';
  } catch {
    statusLine.textContent = 'Setup failed. Close this window and try again.';
  }
  for (const control of controls) control.disabled = false;
  token.focus();
}
form.addEventListener('submit', event => { event.preventDefault(); void choose(true); });
document.querySelector('#providers').addEventListener('click', () => void choose(false));
