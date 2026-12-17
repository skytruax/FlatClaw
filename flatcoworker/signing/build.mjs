import { existsSync } from 'node:fs';
import { build, Platform, Arch } from 'electron-builder';
import pkg from '../package.json' with { type: 'json' };

const { env, arch, platform } = process;
if (env.GITHUB_EVENT_NAME !== 'workflow_dispatch' || env.GITHUB_REF_PROTECTED !== 'true' ||
    env.RUNNER_ENVIRONMENT !== 'github-hosted' || !['win32', 'darwin'].includes(platform) ||
    !['x64', 'arm64'].includes(arch) || arch !== env.ARCH || arch !== env.RUNNER_ARCH?.toLowerCase()) {
  throw new Error('Signing requires the matching native hosted runner on a protected manual dispatch');
}
if (existsSync('dist')) throw new Error('Refusing to sign over existing output');

function required(name, pattern) {
  const value = env[name];
  if (!value || !pattern.test(value)) throw new Error(`Missing or invalid ${name}`);
  return value;
}

const mac = platform === 'darwin';
const suffix = mac ? `macos-${arch}.dmg` : `windows-${arch}.exe`;
if (env.INSTALLER !== `FlatCoworker-${pkg.version}-${suffix}`) throw new Error('Unexpected installer name');

// The API merges these overrides into package.json's existing build configuration.
const config = { forceCodeSigning: true };
if (mac) {
  required('CSC_KEYCHAIN', /^\/.+\.keychain-db$/);
  config.mac = {
    identity: required('CSC_NAME', /^[0-9A-F]{40}$/),
    type: 'distribution',
    hardenedRuntime: true, // @electron/osx-sign passes --timestamp by default.
    entitlements: 'signing/entitlements.plist',
    entitlementsInherit: 'signing/entitlements.plist',
    notarize: false, // macos.sh requires explicit acceptance and stapling of both submissions.
  };
} else {
  config.win = {
    azureSignOptions: {
      endpoint: required('AZURE_SIGNING_ENDPOINT', /^https:\/\/[a-z0-9-]+\.codesigning\.azure\.net\/?$/),
      codeSigningAccountName: required('AZURE_SIGNING_ACCOUNT', /^[A-Za-z0-9-]+$/),
      certificateProfileName: required('AZURE_CERTIFICATE_PROFILE', /^[A-Za-z0-9_-]+$/),
      publisherName: required('WINDOWS_PUBLISHER', /^CN=[^\r\n]+$/),
      fileDigest: 'SHA256',
      timestampRfc3161: 'http://timestamp.acs.microsoft.com',
      timestampDigest: 'SHA256',
    },
  };
  config.nsis = { artifactName: env.INSTALLER, runAfterFinish: false };
}

await build({
  config,
  targets: Platform.current().createTarget(mac ? 'dir' : 'nsis', Arch[arch]),
  publish: 'never',
});
