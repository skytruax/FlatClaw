import flatcode from "@/data/flatcode.json";
import plugin from "@/data/flatcode-pycharm.json";
import preview from "@/data/flatcoworker-preview.json";
import release from "@/data/flatcoworker.json";
import { GITHUB_URL } from "@/lib/site";

// The extension and desktop app ship independently, sometimes under different tags.
function releaseLinks(tag: string) {
  return {
    assets: `${GITHUB_URL}/releases/download/${tag}`,
    notes: `${GITHUB_URL}/releases/tag/${tag}`,
  };
}

export const extension = { ...flatcode, ...releaseLinks(flatcode.release) };
export const pycharm = { ...plugin, url: `${releaseLinks(plugin.release).assets}/${plugin.file}` };
export const fileSize = (bytes: number) => `${Math.ceil(bytes / 1_000_000)} MB`;

const platforms = [
  ["windows-x64.exe", "Windows", "Intel or AMD (x64)"],
  ["windows-arm64.exe", "Windows", "Arm (arm64)"],
  ["macos-arm64.dmg", "macOS", "Apple silicon (arm64)"],
  ["macos-x64.dmg", "macOS", "Intel (x64)"],
] as const;

// Only an empty signed manifest permits the explicitly approved ZIP preview.
// A partial or invalid signed release must never fall back to unsigned downloads.
function desktopDownloads() {
  const signed: { version: string | null; files: typeof preview.files } = release;
  const unsigned = signed.version === null && signed.files.length === 0;
  const { version, files } = unsigned ? preview : signed;
  if (unsigned && (preview.tag !== "v0.4.9" || version !== "0.2.0")) return null;
  if (!version || !/^\d+\.\d+\.\d+(-[a-zA-Z0-9.-]+)?$/.test(version) || files.length !== platforms.length) return null;

  for (const [i, [suffix]] of platforms.entries()) {
    const { file, bytes, sha256 } = files[i];
    const target = unsigned ? `unsigned.1-${suffix.split(".")[0]}.zip` : suffix;
    if (file !== `FlatCoworker-${version}-${target}` || !Number.isSafeInteger(bytes) || bytes <= 0 || !/^[a-f0-9]{64}$/.test(sha256)) return null;
  }

  return {
    version,
    unsigned,
    ...releaseLinks(unsigned ? preview.tag : `flatcoworker-v${version}`),
    files: files.map((file, i) => ({ ...file, system: platforms[i][1], label: platforms[i][2] })),
  };
}

export const desktop = desktopDownloads();
