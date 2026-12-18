import sharp from 'sharp';

// Windows Corepack installs .cmd shims, not executables. All arguments are
// fixed package commands or relative paths from the overlay, never user input.
export function packageTool(name, args, windows) {
  if (!windows) return { file: name, args };
  if (!['corepack', 'pnpm'].includes(name) || !args.every(arg => /^[\w./-]+$/.test(arg))) {
    throw new Error('Unexpected package command');
  }
  return { file: 'cmd.exe', args: ['/d', '/c', `${name}.cmd`, ...args] };
}

// Forge uses the .ico instead of the .png on Windows. Each directory entry
// points to one true-color PNG; zero denotes a 256-pixel dimension in ICO.
export async function makeIco(icon) {
  const sizes = [16, 24, 32, 48, 64, 128, 256];
  const frames = await Promise.all(sizes.map(size => sharp(icon).resize(size, size).ensureAlpha().png().toBuffer()));
  const header = Buffer.alloc(6 + 16 * frames.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(frames.length, 4);
  let offset = header.length;
  frames.forEach((frame, index) => {
    const entry = 6 + 16 * index;
    header[entry] = header[entry + 1] = sizes[index] % 256;
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(frame.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += frame.length;
  });
  return Buffer.concat([header, ...frames]);
}
