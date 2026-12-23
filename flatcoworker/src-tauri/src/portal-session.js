// Runs only in the private window. Compare the Portal session with the opaque
// Gateway account ID here, without sending either identity through IPC.
(() => {
  const expected = '__ACCOUNT__';
  if (window !== window.top || location.protocol === 'about:') return;
  const dismiss = () => location.replace('/desktop/approvals/close');
  window.addEventListener('keydown', event => {
    if (event.key === 'Escape' || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'w')) {
      event.preventDefault();
      dismiss();
    }
  }, true);
  function addClose() {
    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = 'Close';
    close.onclick = dismiss;
    close.style.cssText = 'position:fixed;right:12px;bottom:12px;z-index:2147483647;background:Canvas;color:CanvasText;padding:7px 14px;border:1px solid GrayText;border-radius:8px;cursor:pointer';
    document.body.append(close);
  }
  document.addEventListener('DOMContentLoaded', addClose, {once:true});
  const pages = ['/me/approvals', '/me/scheduled', '/desktop/approvals'];
  function lock() {
    const page = document.documentElement;
    page.inert = true;
    page.style.visibility = 'hidden';
  }

  // Next.js may complete a sign-in with a history update instead of a document
  // navigation. Route page changes back through the native allowlist and verify
  // each new document before it can be used. Leave same-page state updates alone.
  for (const method of ['pushState', 'replaceState']) {
    const change = history[method].bind(history);
    history[method] = (state, title, url) => {
      const target = new URL(url ?? location.href, location.href);
      if (target.origin !== location.origin || target.username || target.password) return;
      if (target.pathname === location.pathname && target.search === location.search) {
        return change(state, title, url);
      }
      lock();
      location.replace(target.href);
    };
  }
  // A legacy member page may include the Portal's full navigation menu.
  document.addEventListener('click', event => {
    const link = event.target.closest?.('a[href]');
    if (link && !pages.includes(link.pathname)) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);
  if (!pages.includes(location.pathname)) return;
  if (document.documentElement) lock();
  else {
    const root = new MutationObserver(() => {
      if (document.documentElement) { root.disconnect(); lock(); }
    });
    root.observe(document, {childList:true});
  }
  async function verify() {
    lock();
    let problem;
    try {
      const response = await fetch('/api/auth/session', {cache:'no-store', redirect:'error', signal:AbortSignal.timeout(10000)});
      const id = response.ok && (await response.json())?.user?.id;
      if (typeof id !== 'string' || !id) throw new Error('Missing account');
      const data = new TextEncoder().encode(JSON.stringify([location.origin, id]));
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
      if ([...digest].map(b => b.toString(16).padStart(2, '0')).join('') !== expected) {
        problem = 'This Portal account does not match your connected device.';
      }
    } catch {
      problem = 'Could not verify the Portal account.';
    }
    const page = document.documentElement;
    if (problem) {
      const message = document.createElement('p');
      message.textContent = `${problem} In FlatCoworker, choose Commands > End Portal sign-in and try again.`;
      document.body.replaceChildren(message);
      addClose();
    }
    page.inert = false;
    page.style.visibility = '';
  }
  document.addEventListener('DOMContentLoaded', verify, {once:true});
  window.addEventListener('pagehide', lock);
  window.addEventListener('pageshow', event => { if (event.persisted) verify(); });
})();
