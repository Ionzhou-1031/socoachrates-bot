// 将 skill/system_prompt.md 同步到 client/src/skill.md（供前端 ?raw 导入）
// 用法：node scripts/sync-skill.mjs（修改 skill 后执行一次即可）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const src = path.join(__dirname, '..', 'skill', 'system_prompt.md');
const dst = path.join(__dirname, '..', 'client', 'src', 'skill.md');

fs.copyFileSync(src, dst);
console.log('已同步 skill → client/src/skill.md（', fs.statSync(dst).size, 'bytes）');
