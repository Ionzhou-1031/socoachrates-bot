// 内置 Socoachrates skill（由 scripts/sync-skill.mjs 从 skill/system_prompt.md 同步而来）
// 修改 skill 后执行 npm run sync-skill 并重新构建即可生效。
import raw from './skill.md?raw';

export const SKILL_TEXT = raw;
