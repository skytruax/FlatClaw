// Run `npm run artwork` with Chrome installed. Artwork is built separately
// from Next so a normal website build only needs the exported images.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright-core";
import sharp from "sharp";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Check, CodeXml, Cpu, Files, GitBranch, Network, Table2, TriangleAlert } from "lucide-react";

const root = resolve(import.meta.dirname, "..");
const load = (file) => readFileSync(resolve(root, file));
const logo = (name) => load(`public/branding/${name}.svg`).toString();
const font = (name) => load(`node_modules/@fontsource-variable/${name}/files/${name}-latin-wght-normal.woff2`).toString("base64");
const icon = (Icon, size) => renderToStaticMarkup(createElement(Icon, { size, strokeWidth: 1.8 }));
const repeat = (n, draw) => Array.from({ length: n }, (_, i) => draw(i)).join("");

// Three independently tapered sets of engraved lines reference the claw's
// sweep. The mark itself always uses the original path, upright and unscaled in aspect.
function field(light = false) {
  return `<svg class="field" viewBox="0 0 800 540" preserveAspectRatio="xMidYMid slice">
    <defs>
      <linearGradient id="lines"><stop stop-color="#0099ff"/><stop offset=".45" stop-color="#d5faff"/>
        <stop offset=".84" stop-color="#51c5ff"/><stop offset="1" stop-color="#0099ff"/></linearGradient>
      <pattern width="28" height="28" patternUnits="userSpaceOnUse" id="dots"><circle cx="1.5" cy="1.5" r="1.15" fill="${light ? "#006bb2" : "#b4ecff"}"/></pattern>
    </defs>
    <rect width="800" height="540" fill="url(#dots)" opacity=".21"/>
    <g stroke="url(#lines)" fill="none" opacity="${light ? ".65" : ".83"}">
    ${repeat(3, band => repeat(34, i => {
      const y = i * 4 + band * 104;
      return `<path opacity="${.06 + .52 * (i / 33) ** 3}" d="M-30 ${129 + y} C ${135 + i} ${70 + y}, 254 ${-155 + y * .95}, 466 ${63 + y * .85} S 741 ${552 - y * .54}, 853 ${145 - y * .52}"/>`;
    }))}</g></svg>`;
}

const style = `
  @font-face{font-family:Inter;src:url(data:font/woff2;base64,${font("inter")});font-weight:100 900}
  @font-face{font-family:Mono;src:url(data:font/woff2;base64,${font("jetbrains-mono")});font-weight:100 800}
  *{box-sizing:border-box}body{margin:0;color:white;font:500 24px Inter;letter-spacing:-.02em}
  .scene{width:800px;height:540px;position:relative;isolation:isolate;overflow:hidden;background:
    radial-gradient(ellipse at 85% 35%,#0587d6,transparent 54%),radial-gradient(ellipse at 0% 100%,#224e96,transparent 64%),#091832}
  .field{position:absolute;inset:0;width:100%;height:100%;z-index:-1}
  .chip{position:absolute;display:grid;place-items:center;border-radius:26%;background:linear-gradient(144deg,#50d1ff,#0099ff 40%,#0653af 95%);
    border:1.6px solid #ddf8ffad;box-shadow:inset 0 2px 4px #fff8,inset 0 -5px 6px #0448aa5c,0 5px 0 #084ea6,0 16px 26px #00296059}
  .chip svg{width:72%;height:72%;margin:5% 0 0 5%;color:white}
  .panel{position:absolute;width:612px;left:94px;height:336px;top:108px;border-radius:24px;
    border:1px solid #d5eeff77;box-shadow:0 42px 55px -14px #001c4166,0 14px 32px #001c4133}
  .panel header{display:flex;align-items:center;justify-content:space-between;height:95px;padding:0 31px 0 143px;font-size:32px;font-weight:700}
  .panel .chip{width:106px;height:106px;left:15px;top:-32px}
  .panel small{display:flex;gap:10px;align-items:center;font:500 21px Mono;color:#a5c8ef}
  .panel footer{position:absolute;bottom:0;left:0;width:100%;height:79px;display:flex;align-items:center;gap:14px;padding:0 34px;font-size:25px;font-weight:600}
  .code{background:linear-gradient(160deg,#20456a,#0e2341 56%,#0a1a33);box-shadow:inset 0 2px 1px #d1f4ff4f,0 32px 40px #04152ca8}
  .back{position:absolute;inset:90px 107px 116px;border-radius:26px;transform:rotate(-6deg);background:linear-gradient(115deg,#0a8fe8,#184b9a 40%,#4ecbff);
    border:2px solid #a0e1ff99;box-shadow:0 0 32px #27b5ff45}
  .back.second{transform:rotate(5deg);background:linear-gradient(45deg,#21599a,#40d9ff70);backdrop-filter:blur(12px)}
  .diff{padding:20px 0;background:#07172cc9;font:500 23px/60px Mono;letter-spacing:-.025em;color:#e2edff}
  .diff div{display:flex;gap:18px;padding-left:25px;border-left:5px solid}
  .diff b{color:#85d8ff;font-weight:500}.diff i{font-style:normal;color:#bbcde4}
  .diff strong{display:inline-block;text-align:center;padding:0 6px;line-height:35px;border-radius:4px}
  .diff .old{background:#ff718515;border-color:#ff95a3}.old strong{background:#be4f6266;color:#ffc5ce}
  .diff .new{background:#44ffd615;border-color:#60e9c9}.new strong{background:#11a78966;color:#adffde}
  .code footer{color:#a1ffe1}.pass{display:grid;place-items:center;width:34px;height:34px;border-radius:100%;background:#7af0cf;color:#102e40}
  .bars{display:flex;gap:6px;margin-left:auto}.bars span{background:#6aebc9;width:23px;height:9px;border-radius:6px}
  .paper{background:radial-gradient(ellipse at 74% 16%,#fff,transparent 68%),linear-gradient(140deg,#b2e6ff,#e9f7ff 52%,#87caff)}
  .folder{position:absolute;top:45px;left:85px;transform:rotate(-6deg);filter:drop-shadow(0 28px 30px #01417d50)}
  .sheet{position:absolute;inset:101px 104px 97px;border:1px solid #f7fdff;background:#d6edff;transform:rotate(6deg);border-radius:20px;box-shadow:0 7px 18px #10407135}
  .sheet.second{background:#f4faff;transform:rotate(3deg)}
  .bids{color:#22314a;background:linear-gradient(145deg,#fff,#f7fbff);border-color:#ffffff}
  .bids small{font:600 21px Inter;color:#415a80}.bids footer{background:#e6f4ff;color:#09568b;border-radius:0 0 23px 23px}
  .price{display:flex;justify-content:space-between;align-items:center;margin:0 36px;border-top:1px solid #ccdded;height:80px;font-weight:600}
  .price svg{color:#0074c2;margin-right:14px}.price b{margin-left:auto;font-size:34px;font-variant-numeric:tabular-nums}
  .price em{font-size:20px;color:#006bb2;margin-left:20px;background:#e3f4ff;padding:6px 12px;border-radius:7px;font-style:normal}
  .gateway{background:radial-gradient(ellipse at center,#105998,transparent 64%),linear-gradient(145deg,#0e213e,#102a49)}
  .gateway .field{opacity:.28}.wire{position:absolute;inset:0;width:100%;height:100%}
  .gateway .chip{width:144px;height:144px;left:328px;top:192px}
  .endpoint{position:absolute;font-size:26px;font-weight:650;display:flex;flex-direction:column;align-items:center;gap:12px;width:212px}
  .endpoint span{display:grid;place-items:center;height:86px;width:86px;background:linear-gradient(140deg,#33669b,#183456);border:1.5px solid #a9deff85;border-radius:23px;box-shadow:0 8px 20px #03152e75,inset 0 2px #ffffff29}
  .endpoint small{font-size:20px;color:#a3dfff;font-weight:500}.gateway .label{position:absolute;text-align:center;top:365px;width:100%;font-weight:700;font-size:28px}
  .poster{width:952px;height:504px;background:radial-gradient(ellipse at 82% 54%,#058cd9,transparent 55%),linear-gradient(130deg,#111e36,#073f7e)}
  .poster .field{opacity:.66}.poster .brand{position:absolute;width:334px;left:76px;top:110px}
  .watch{display:flex;align-items:center;gap:18px;position:absolute;left:81px;top:303px;font-size:29px;font-weight:650}
  .play{display:grid;place-items:center;width:70px;height:70px;border-radius:50%;background:white;box-shadow:0 0 0 10px #fff2,0 0 35px #0099ff66}
  .watch small{font:500 22px Mono;color:#c1e9ff;border-left:2px solid #bce7ff70;padding-left:18px}
  .stack{position:absolute;top:125px;left:514px;width:350px;height:250px}
  .slab{position:absolute;left:42px;width:265px;height:265px;border-radius:34px;transform:scaleY(.56) rotate(45deg);
    background:linear-gradient(155deg,#68e6ff,#0099ff 40%,#0052a7 92%);border:3px solid #b2faff;
    box-shadow:0 0 0 2px #0099ff, 5px 5px #0babea,10px 10px #1573cd,12px 12px #84eeff,16px 16px 56px #0099ffb0,30px 30px 68px #091832bb,inset 0 0 44px #f1fdff88}
  .slab:before,.slab:after{content:'';position:absolute;inset:24px;border-radius:15px;border:2px solid #96e8ffb0}
  .slab:after{inset:45px;border:2px dashed #c8f3ff8c}.slab:first-child{top:66px}.slab:nth-child(2){top:-5px;opacity:.94}.slab:last-child{top:-76px}
  .slab svg{transform:rotate(-45deg);position:absolute;inset:70px;color:white;width:120px;height:120px}
  .share{width:1200px;height:630px;background:linear-gradient(125deg,#14233b,#223e61);padding:68px 64px}
  .share>.field{opacity:.18}.share .brand{width:462px}.share h1{font:700 65px/1.1 Inter;letter-spacing:-.035em;margin:96px 0 20px}
  .share p{font-size:33px;line-height:1.32;font-weight:500;max-width:445px;margin:0;color:#b7e3ff}
  .share address{font-size:26px;font-style:normal;position:absolute;bottom:68px;color:#aacae9}
  .share .art{position:absolute;left:547px;top:109px;transform:scale(.76);transform-origin:top left;border:2px solid #a6cffa66;box-shadow:0 30px 42px #041c3880;border-radius:28px;overflow:hidden}
  .share .stack{left:745px;top:190px;transform:scale(1.13)}.share.platform h1{font-size:57px;max-width:645px;margin-top:84px;text-wrap:balance}
`;

const chip = `<div class="chip">${logo("mark")}</div>`;
const code = `<div class="scene">${field()}
  <div class="back"></div><div class="back second"></div>
  <article class="panel code">${chip}
    <header>FlatCode<small>${icon(GitBranch, 24)} total.js</small></header>
    <div class="diff">${[1, 0].map(i => `<div class="${i ? "old" : "new"}"><i>${i ? "-" : "+"}</i><span><b>for</b> (let i = <strong>${i}</strong>; i &lt; items.length; i++)</span></div>`).join("")}</div>
    <footer><span class="pass">${icon(Check, 25)}</span>5 tests passed<div class="bars">${repeat(5, () => "<span></span>")}</div></footer>
  </article></div>`;

const coworker = `<div class="scene paper">${field(true)}
  <svg class="folder" width="630" height="410"><defs><linearGradient id="folder" x2=".95" y2=".4">
    <stop stop-color="#0573cf"/><stop offset=".6" stop-color="#0099ff"/><stop offset="1" stop-color="#73daff"/>
  </linearGradient></defs><path fill="url(#folder)" d="M27 0H200 Q215 0 225 12L249 36 Q256 44 274 44H602Q630 44 630 72V380Q630 406 602 406H27Q0 406 0 379V27Q0 0 27 0Z"/></svg>
  <div class="sheet"></div><div class="sheet second"></div>
  <article class="panel bids">${chip}
    <header>FlatCoworker<small>Estimating</small></header>
    <div class="price">${icon(Table2, 31)}Bid A<em>$8,400 lower</em><b>$186,200</b></div>
    <div class="price">${icon(Table2, 31)}Bid B<b>$194,600</b></div>
    <footer>${icon(TriangleAlert, 31)}Bid A excludes site cleanup.</footer>
  </article></div>`;

const gateway = `<div class="scene gateway">${field()}
  <svg class="wire" fill="none" stroke="#70d4ff" stroke-width="3">
    <path d="M176 135H212 Q235 135 247 159L279 221Q289 241 306 241H341 M176 358H211Q235 358 246 340L273 307Q283 293 299 293H340
      M624 135H588 Q565 135 553 159L521 221Q511 241 494 241H459 M624 358H589Q565 358 554 340L527 307Q517 293 501 293H460"/>
    <g fill="white">${[216,584].map(x=>`<circle cx="${x}" cy="135" r="6"/><circle cx="${x}" cy="358" r="6"/>`).join("")}</g>
  </svg>${chip}<div class="label">Gateway</div>
  ${[[CodeXml,"FlatCode","VS Code"],[Cpu,"Inference","SGLang"],[Files,"FlatCoworker","Desktop"],[Network,"MCP tools","Jira, Drive"]].map(([Icon,title,sub],i)=>
    `<div class="endpoint" style="left:${i%2 ? 562 : 26}px;top:${i<2 ? 92 : 315}px"><span>${icon(Icon, 46)}</span>${title}<small>${sub}</small></div>`).join("")}
  </div>`;

const stack = `<div class="stack"><div class="slab"></div><div class="slab"></div><div class="slab">${icon(Cpu, 120)}</div></div>`;
const poster = `<div class="scene poster">${field()}${stack}
  <div class="brand">${logo("wordmark-tagline-white")}</div>
  <div class="watch"><span class="play"><svg width="28" height="32"><path fill="#006bb2" d="M5 1L28 16L5 31Z"/></svg></span>Play demo <small>0:30</small></div>
  </div>`;

function share(title, detail, visual) {
  return `<div class="scene share ${visual ? "" : "platform"}">${field()}
    <div class="brand">${logo("kirk-flatclaw-lockup-tagline-white")}</div>
    <h1>${title}</h1><p>${detail}</p><address>flatclaw.org</address>
    ${visual ? `<div class="art">${visual}</div>` : stack}</div>`;
}

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome" });
try {
  const page = await browser.newPage({ deviceScaleFactor: 2, viewport: { width: 1200, height: 630 } });
  async function render(path, scene) {
    await page.setContent(`<!doctype html><style>${style}</style>${scene}`);
    await page.evaluate(() => document.fonts.ready);
    const image = sharp(await page.locator("body > .scene").screenshot());
    const output = path.endsWith(".png") ? image.resize(1200, 630).png({ palette: true, compressionLevel: 9, dither: .35 }) : image.webp({ quality: 90, effort: 6, smartSubsample: true });
    const { size, width, height } = await output.toFile(resolve(root, path));
    console.log(path, `${width}x${height}`, `${Math.round(size / 1024)} KiB`);
  }
  await render("public/branding/platform-tour.webp", poster);
  await render("public/branding/flatcode.webp", code);
  await render("public/branding/flatcoworker.webp", coworker);
  await render("public/branding/gateway.webp", gateway);
  await render("app/opengraph-image.png", share("The AI platform you own, on infrastructure you control", ""));
  await render("app/flatcode/opengraph-image.png", share("FlatCode", "A coding agent for VS Code, built on Kilo Code.", code));
  await render("app/flatcoworker/opengraph-image.png", share("FlatCoworker", "Compare bids with your team’s files and tools.", coworker));
} finally {
  await browser.close();
}
