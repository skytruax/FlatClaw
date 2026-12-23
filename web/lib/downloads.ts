import flatcode from "@/data/flatcode.json";
import plugin from "@/data/flatcode-pycharm.json";
import release from "@/data/flatcoworker.json";
import { GITHUB_URL, SITE_VERSION } from "@/lib/site";

// The extension and desktop app ship independently, sometimes under different tags.
function releaseLinks(tag: string) {
  return {
    assets: `${GITHUB_URL}/releases/download/${tag}`,
    notes: `${GITHUB_URL}/releases/tag/${tag}`,
  };
}

export const extension = {
  ...flatcode,
  ...releaseLinks(flatcode.release),
  readme: `${GITHUB_URL}/blob/${flatcode.release}/flatcode/README.md`,
};
export const hasCurrentLinuxVsix = flatcode.release === SITE_VERSION && flatcode.files.some(({ file }) => file.endsWith("-linux-x64.vsix"));
type VsixRelease = Pick<typeof flatcode, "version" | "release" | "files">;
const previous = (flatcode as VsixRelease & { previous?: VsixRelease }).previous;
export const vsixReleases = previous ? [extension, { ...previous, ...releaseLinks(previous.release) }] : [extension];
export const pycharm = { ...plugin, url: `${releaseLinks(plugin.release).assets}/${plugin.file}` };
export const fileSize = (bytes: number) => `${Math.ceil(bytes / 1_000_000)} MB`;
export const nativeDesktop = {
  version: "0.3.7",
  archive: `${GITHUB_URL}/archive/refs/tags/${SITE_VERSION}.zip`,
  source: `${GITHUB_URL}/tree/${SITE_VERSION}/flatcoworker`,
  readme: `${GITHUB_URL}/blob/${SITE_VERSION}/flatcoworker/README.md`,
};

const platforms = [
  ["windows-x64.exe", "Windows", "Intel or AMD (x64)"],
  ["windows-arm64.exe", "Windows", "Arm (arm64)"],
  ["macos-arm64.dmg", "macOS", "Apple silicon (arm64)"],
  ["macos-x64.dmg", "macOS", "Intel (x64)"],
] as const;

// Never fall back to the historical ZIPs when signed installers are missing.
function desktopDownloads() {
  const { version, files }: {
    version: string | null;
    files: { file: string; bytes: number; sha256: string }[];
  } = release;
  if (!version || !/^\d+\.\d+\.\d+(-[a-zA-Z0-9.-]+)?$/.test(version) || files.length !== platforms.length) return null;

  for (const [i, [target]] of platforms.entries()) {
    const { file, bytes, sha256 } = files[i];
    if (file !== `FlatCoworker-${version}-${target}` || !Number.isSafeInteger(bytes) || bytes <= 0 || !/^[a-f0-9]{64}$/.test(sha256)) return null;
  }

  return {
    version,
    ...releaseLinks(`flatcoworker-v${version}`),
    files: files.map((file, i) => ({ ...file, system: platforms[i][1], label: platforms[i][2] })),
  };
}

export const desktop = desktopDownloads();
