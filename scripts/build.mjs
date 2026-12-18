import { mkdir, writeFile } from 'node:fs/promises';
import { build } from 'esbuild';

const header = `// ==UserScript==
// @name         2048 游戏能力追踪反馈器
// @namespace    https://play2048.co/
// @version      2.10.1
// @description  记录合格 2048 对局，展示统计、评级与成就
// @match        https://play2048.co/
// @match        https://play2048.co/classic
// @run-at       document-end
// @sandbox      raw
// @noframes
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        GM_listValues
// ==/UserScript==
`;

const result = await build({
  entryPoints: ['src/main.js'],
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: 'chrome120',
  loader: { '.css': 'text' },
  charset: 'utf8',
  write: false,
  legalComments: 'none'
});

await mkdir('dist', { recursive: true });
await writeFile('dist/2048-tracker.user.js', `${header}\n${result.outputFiles[0].text}`);
