import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import sharp from 'sharp';
import { buildKilo } from './build-kilo.mjs';

export async function bundle(target, entry) {
  await mkdir(target, { recursive: true });
  const core = await buildKilo(target);
  const { metafile } = await build({ entryPoints: [entry], bundle: true, minify: true, external: ['./engine.js'],
    target: ['safari16', 'chrome105'], metafile: true, outfile: `${target}/ui.js`,
    plugins: [{ name: 'pinned-kilo-ui', setup(build) {
      build.onResolve({ filter: /^kilo:/ }, args => ({ path: args.path.slice(5), namespace: 'kilo' }));
      build.onLoad({ filter: /.*/, namespace: 'kilo' }, ({ path }) => ({ contents: core.helpers.get(path), loader: 'ts' }));
    } }],
  });
  if (Object.keys(metafile.inputs).some(path => path.startsWith('kilo:') ? !core.helpers.has(path.slice(5))
    : !/^(renderer|node_modules)\//.test(path) || /electron|kilo-desktop/i.test(path))) {
    throw new Error('Unexpected native UI dependency.');
  }
  // Read by the Rust build for the macOS launcher. It is rule text, not a page.
  await writeFile(`${target}/seatbelt-base.sb`, core.seatbelt);
  for (const file of ['index.html', 'style.css', 'editor.css', 'workbench.css', 'appearance.css']) {
    await copyFile(`renderer/${file}`, `${target}/${file}`);
  }
  const font = 'node_modules/@fontsource-variable/inter';
  await copyFile('../LICENSE', `${target}/LICENSE`);
  await copyFile(`${font}/files/inter-latin-wght-normal.woff2`, `${target}/inter.woff2`);
  const brand = '../web/public/branding';
  await copyFile(`${brand}/wordmark-white.svg`, `${target}/brand.svg`);
  await copyFile('../web/public/partners/kirk-tech-solutions.svg', `${target}/partner.svg`);
  const claw = await readFile(`${brand}/mark.svg`, 'utf8');
  await writeFile(`${target}/mark.svg`, claw.replace('currentColor', '#22314A'));
  const icon = await sharp(Buffer.from(claw.replace('currentColor', '#FFFFFF'))).resize(810, 810).png().toBuffer();
  const tile = '<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024"><rect width="1024" height="1024" rx="220" fill="#22314A"/></svg>';
  await sharp(Buffer.from(tile)).composite([{ input: icon }]).png().toFile(`${target}/icon.png`);
  const licenses = [...core.licenses, '@tauri-apps/api/LICENSE_MIT', '@fontsource-variable/inter/LICENSE', 'lucide/LICENSE', 'markdown-it/LICENSE',
    'entities/LICENSE', 'linkify-it/LICENSE', 'mdurl/LICENSE', 'uc.micro/LICENSE.txt', 'punycode.js/LICENSE-MIT.txt'];
  const notices = await Promise.all(licenses.map(async file => `${file}\n${await readFile(`node_modules/${file}`, 'utf8')}`));
  notices.push(await readFile('../branding/NOTICE.md', 'utf8'));
  notices.unshift(core.notice);
  await writeFile(`${target}/NOTICES.txt`, notices.join('\n\n'));
  const uiSha256 = createHash('sha256').update(await readFile(`${target}/ui.js`)).digest('hex');
  await writeFile(`${target}/core.json`, JSON.stringify({ ...core.manifest, uiSha256 }));
}

if (import.meta.main) {
  const target = 'out/native';
  await rm(target, { recursive: true, force: true });
  await bundle(target, 'renderer/app.js');
}
