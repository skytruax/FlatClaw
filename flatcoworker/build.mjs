import { build } from 'esbuild';
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import sharp from 'sharp';
import { buildKilo } from './build-kilo.mjs';

export async function bundle(target, entry, kilo) {
  await mkdir(target, { recursive: true });
  await build({ entryPoints: [entry], bundle: true, minify: true, outfile: `${target}/ui.js` });
  for (const file of ['index.html', 'style.css']) {
    await copyFile(`renderer/${file}`, `${target}/${file}`);
  }
  const font = 'node_modules/@fontsource-variable/inter';
  await copyFile('../LICENSE', `${target}/LICENSE`);
  await copyFile(`${font}/files/inter-latin-wght-normal.woff2`, `${target}/inter.woff2`);
  const brand = '../web/public/branding';
  await copyFile(`${brand}/kirk-flatclaw-lockup-white.svg`, `${target}/brand.svg`);
  const claw = await readFile(`${brand}/mark.svg`, 'utf8');
  await writeFile(`${target}/mark.svg`, claw.replace('currentColor', '#22314A'));
  const icon = await sharp(Buffer.from(claw.replace('currentColor', '#FFFFFF'))).resize(810, 810).png().toBuffer();
  const tile = '<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024"><rect width="1024" height="1024" rx="220" fill="#22314A"/></svg>';
  await sharp(Buffer.from(tile)).composite([{ input: icon }]).png().toFile(`${target}/icon.png`);
  const licenses = ['@fontsource-variable/inter/LICENSE', 'lucide/LICENSE', 'markdown-it/LICENSE',
    'entities/LICENSE', 'linkify-it/LICENSE', 'mdurl/LICENSE', 'uc.micro/LICENSE.txt', 'punycode.js/LICENSE-MIT.txt'];
  if (kilo) licenses.push('electron/LICENSE', ...kilo.licenses);
  const notices = await Promise.all(licenses.map(async file => `${file}\n${await readFile(`node_modules/${file}`, 'utf8')}`));
  notices.push(await readFile('../branding/NOTICE.md', 'utf8'));
  if (kilo) notices.unshift(kilo.notice);
  await writeFile(`${target}/NOTICES.txt`, notices.join('\n\n'));
}

if (import.meta.main) {
  const target = 'out/app';
  await rm(target, { recursive: true, force: true });
  await bundle(target, 'renderer/app.js', await buildKilo(target));
}
