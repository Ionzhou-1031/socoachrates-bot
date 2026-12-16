// 把 skill/system_prompt.md 全文注入工作区根目录的 preview.html（纯前端单文件，需内嵌 system prompt）
// 用法：node scripts/build-preview.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const skillPath = path.join(__dirname, '..', 'skill', 'system_prompt.md');
const previewPath = path.resolve(__dirname, '..', '..', 'preview.html');

const skill = fs.readFileSync(skillPath, 'utf8');
let html = fs.readFileSync(previewPath, 'utf8');

const marker = /var SKILL_TEXT = .*; \/\/__INJECT_SKILL__/;
const replacement = 'var SKILL_TEXT = ' + JSON.stringify(skill) + '; //__INJECT_SKILL__';

if (!marker.test(html)) {
  console.error('preview.html 中未找到注入标记（var SKILL_TEXT = ...; //__INJECT_SKILL__）');
  process.exit(1);
}
html = html.replace(marker, replacement);
fs.writeFileSync(previewPath, html);
console.log('已注入 skill 全文（', skill.length, '字符）→ preview.html');
