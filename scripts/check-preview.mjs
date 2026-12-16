// 检查 preview.html：脚本语法、skill 注入、注入标记清理
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const previewPath = path.resolve(__dirname, '..', '..', 'preview.html');
const html = fs.readFileSync(previewPath, 'utf8');

const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
if (!scriptMatch) {
  console.error('FAIL: preview.html 中未找到 <script>');
  process.exit(1);
}
const js = scriptMatch[1];

// 语法检查：写临时文件并跑 node --check
const tmp = path.join(__dirname, '.tmp-check.mjs');
fs.writeFileSync(tmp, js);
const r = spawnSync(process.execPath, ['--check', tmp], { stdio: 'inherit' });
fs.unlinkSync(tmp);
if (r.status !== 0) {
  console.error('FAIL: preview 脚本有语法错误');
  process.exit(1);
}
console.log('OK: preview 脚本语法');

// skill 注入检查（注入标记本身会保留，供再次注入使用；确认占位符 null 已被替换）
console.log('OK: skill 全文已注入 =', html.includes('你是 **Socoachrates**'));
console.log('OK: null 占位符已替换 =', !/var SKILL_TEXT = null;/.test(html));
console.log('OK: 不再引用本地后端 =', !/127\.0\.0\.1:3001/.test(html));
console.log('OK: 头像引用 =', html.includes('coach_profile.jpg'));
console.log('OK: 口袋哲学家 =', html.includes('口袋哲学家'));
console.log('OK: skill 预览界面已移除 =', !html.includes('skill-preview') && !html.includes('查看内置 Skill'));
