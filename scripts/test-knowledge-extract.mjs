// 词条提取逻辑单元测试（与 api.js / preview.html 同款正则）
const KNOWLEDGE_RE = /<knowledge>\s*```(?:json)?\s*([\s\S]*?)\s*```\s*<\/knowledge>\s*$/;

function extractKnowledge(text) {
  const m = text.match(KNOWLEDGE_RE);
  if (!m) return { text, cards: [] };
  let cards = [];
  try {
    const arr = JSON.parse(m[1].trim());
    if (Array.isArray(arr)) {
      cards = arr
        .filter((c) => c && typeof c === 'object' && typeof c.term === 'string' && c.term.trim() !== '')
        .map((c) => ({
          term: String(c.term).trim(),
          explain: String(c.explain || '').trim(),
          source: String(c.source || '').trim(),
          link: String(c.link || '').trim(),
        }));
    }
  } catch {
    cards = [];
  }
  return { text: text.slice(0, m.index).trimEnd(), cards };
}

let pass = 0, fail = 0;
function check(name, cond) {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name); }
}

// 1. 正常词条块（末尾）
const t1 = '你的前提还没立住。\n\n<knowledge>\n```\n[{"term":"功利主义","explain":"判断一件事该不该做，就看它能不能给最多人带来最大的幸福。","source":"边沁、密尔","link":"你默认了多数人的幸福最重要。"}]\n```\n</knowledge>';
const r1 = extractKnowledge(t1);
check('词条块被剥离', !r1.text.includes('<knowledge>'));
check('正文保留', r1.text.includes('你的前提还没立住'));
check('词条数量=1', r1.cards.length === 1);
check('字段齐全', r1.cards[0].term === '功利主义' && r1.cards[0].source === '边沁、密尔');

// 2. 多词条
const t2 = '结尾。\n<knowledge>\n```\n[{"term":"A","explain":"a","source":"s","link":"l"},{"term":"B","explain":"b","source":"","link":""}]\n```\n</knowledge>';
const r2 = extractKnowledge(t2);
check('多词条=2', r2.cards.length === 2);

// 3. 无词条块 → 原样返回
const t3 = '正常回复，没有词条。';
const r3 = extractKnowledge(t3);
check('无块原样返回', r3.text === t3 && r3.cards.length === 0);

// 4. 非法 JSON（块完整）→ 剥离块、保留正文前的部分
const t4 = '回复。\n<knowledge>\n```\n[not json\n```\n</knowledge>';
const r4 = extractKnowledge(t4);
check('非法 JSON 剥离块', r4.text === '回复。' && r4.cards.length === 0);

// 5. 词条块不在末尾 → 不提取（原文不动）
const t5 = '回复。\n<knowledge>\n```\n[{"term":"A","explain":"a","source":"s","link":"l"}]\n```\n</knowledge>\n后面还有话。';
const r5 = extractKnowledge(t5);
check('非末尾不提取', r5.cards.length === 0 && r5.text === t5);

// 6. 流式中间态（无闭合）→ 不提取、不误伤
const t6 = '回复。\n<knowledge>\n```\n[{"term":"A"';
const r6 = extractKnowledge(t6);
check('流式中间态不提取', r6.cards.length === 0);

// 7. 显示过滤（onDelta 用的 split）
const vis = t1.includes('<knowledge>') ? t1.slice(0, t1.indexOf('<knowledge>')) : t1;
check('流式可见部分不含标记', !vis.includes('<knowledge>') && vis.includes('你的前提还没立住'));

// 8. 未闭合块（流被截断）→ stripIncompleteBlock 剥掉半截 JSON
const t8 = '完整的回复正文。\n<knowledge>\n```\n[{"term":"白板说","explain":"洛克认为人心出生时像一张白纸","source":"洛克","link';
const stripIncomplete = (txt, open, close) => {
  const start = txt.lastIndexOf(open);
  if (start >= 0 && !txt.slice(start).includes(close)) return txt.slice(0, start).trimEnd();
  return txt;
};
const r8 = stripIncomplete(t6, '<knowledge>', '</knowledge>');
check('未闭合词条块被剥离', r8 === '回复。');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
