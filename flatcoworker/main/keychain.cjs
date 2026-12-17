'use strict';

const fs = require('node:fs');
const { credentials, Message } = require('./gateway.cjs');
const { directCredentials } = require('./direct.cjs');

// safeStorage uses Keychain, DPAPI, or the Linux desktop key store. Chromium's
// basic_text fallback is not a secret store. Never persist on that backend.
function keychain(file, storage, platform = process.platform) {
  function available() {
    return storage.isEncryptionAvailable() && (platform !== 'linux' ||
      ['gnome_libsecret', 'kwallet', 'kwallet5', 'kwallet6'].includes(storage.getSelectedStorageBackend()));
  }
  return {
    load() {
      if (!fs.existsSync(file)) return null;
      try {
        if (!available()) throw new Error('locked');
        const saved = JSON.parse(storage.decryptString(fs.readFileSync(file)));
        return saved.provider ? directCredentials(saved) : credentials(saved.address, saved.key, saved.device);
      } catch {
        throw new Message('Could not unlock the saved key. Unlock your system keychain or forget the saved connection.');
      }
    },
    save(login) {
      if (!available()) return false;
      const bytes = storage.encryptString(JSON.stringify(login));
      fs.writeFileSync(file, bytes, { mode: 0o600, flag: 'wx' });
      return true;
    },
    clear() {
      try { fs.rmSync(file, { force: true }); }
      catch { throw new Message('Could not remove the saved key. Ask your administrator to revoke it.'); }
    },
  };
}

module.exports = { keychain };
