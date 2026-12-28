// 小结块提取逻辑单元测试（与 api.js / preview.html 同款正则）
const SUMMARY_RE = /<summary>\s*```(?:json)?\s*([\s\S]*?)\s*```\s*<\/summary>\s*$/;

function extractSummary(text) {
  const m = text.match(SUMMARY_RE);
  if (!m) return { text, summary: null };
  try {
    const obj = JSON.parse(m[1].trim());
    if (!obj || typeof obj !== 'object' || !Array.isArray(obj.dimensions) || obj.dimensions.length === 0) {
      return { text: text.slice(0, m.index).trimEnd(), summary: null };
    }
    const clamp = (v) => {
      const n = Math.round(Number(v));
      return Number.isFinite(n) ? Math.min(5, Math.max(1, n)) : 0;
    };
    const dimensions = obj.dimensions
      .filter((d) => d && typeof d === 'object' && typeof d.name === 'string' && d.name.trim() !== '')
      .map((d) => ({ name: String(d.name).trim(), score: clamp(d.score), reason: String(d.reason || '').trim() }))
      .filter((d) => d.score >= 1);
    if (dimensions.length === 0) return { text: text.slice(0, m.index).trimEnd(), summary: null };
    return { text: text.slice(0, m.index).trimEnd(), summary: { comment: String(obj.comment || '').trim(), dimensions } };
  } catch {
    return { text: text.slice(0, m.index).trimEnd(), summary: null };
  }
}

let pass = 0, fail = 0;
function check(name, cond) {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name); }
}

const dims = [
  { name: '前提—结论结构可识别性', score: 4, reason: '结论清楚' },
  { name: '前提/概念清晰度', score: 3, reason: '效率未定义' },
  { name: '推理形式正确性', score: 3, reason: '归纳偏弱' },
  { name: '前提/证据的真实性与充分性', score: 2, reason: '仅个例' },
  { name: '对反例与反驳的考虑', score: 3, reason: '只回应弱反方' },
  { name: '常见谬误识别', score: 4, reason: '无明显谬误' },
  { name: '表达与结构清晰度', score: 4, reason: '条理清楚' },
];

// 1. 正常小结块（末尾）
const t1 = '这个话题到此为止。你的论证有亮点。\n<summary>\n```\n' + JSON.stringify({ comment: '该归纳论证形式尚可，但证据不足，暂无说服力。', dimensions: dims }) + '\n```\n</summary>';
const r1 = extractSummary(t1);
check('小结块被剥离', !r1.text.includes('<summary>') && r1.text.includes('这个话题到此为止'));
check('评语保留', r1.summary.comment.includes('暂无说服力'));
check('七维齐全', r1.summary.dimensions.length === 7);
check('维度名与分值', r1.summary.dimensions[3].name.includes('证据') && r1.summary.dimensions[3].score === 2);

// 2. 分值钳制（6→5、2.6→3）
const t2 = 'x\n<summary>\n```\n{"comment":"c","dimensions":[{"name":"推理形式正确性","score":6,"reason":""},{"name":"常见谬误识别","score":2.6,"reason":""}]}\n```\n</summary>';
const r2 = extractSummary(t2);
check('分值钳制', r2.summary.dimensions[0].score === 5 && r2.summary.dimensions[1].score === 3);

// 3. 非法 JSON（块完整）→ 剥离块、保留正文
const t3 = '评语。\n<summary>\n```\n[bad\n```\n</summary>';
const r3 = extractSummary(t3);
check('非法 JSON 剥离块', r3.text === '评语。' && r3.summary === null);

// 4. 缺 dimensions → 无小结（块剥离）
const t4 = 'x\n<summary>\n```\n{"comment":"只有评语"}\n```\n</summary>';
const r4 = extractSummary(t4);
check('缺 dimensions 无小结', r4.summary === null && r4.text === 'x');

// 5. 小结块不在末尾 → 不提取
const t5 = 'x\n<summary>\n```\n{"comment":"c","dimensions":[{"name":"a","score":3,"reason":""}]}\n```\n</summary>\n后面还有话。';
const r5 = extractSummary(t5);
check('非末尾不提取', r5.summary === null);

// 6. 流式中间态 → 不提取
const t6 = 'x\n<summary>\n```\n{"comment":"c","dimens';
const r6 = extractSummary(t6);
check('流式中间态不提取', r6.summary === null);

// 7. 显示过滤（handleSummarize 的 stripMarkers）
const strip = (t) => {
  const idxs = [t.indexOf('<summary>'), t.indexOf('<knowledge>')].filter((i) => i >= 0);
  return idxs.length > 0 ? t.slice(0, Math.min(...idxs)) : t;
};
check('流式可见部分不含标记', !strip(t1).includes('<summary>') && strip(t1).includes('你的论证有亮点'));

// 8. 未闭合小结块（流被截断）→ stripIncompleteBlock 剥掉
const t8 = '评语正文。\n<summary>\n```\n{"comment":"c","dimensi';
const stripIncomplete = (txt, open, close) => {
  const start = txt.lastIndexOf(open);
  if (start >= 0 && !txt.slice(start).includes(close)) return txt.slice(0, start).trimEnd();
  return txt;
};
const r8 = stripIncomplete(t6, '<summary>', '</summary>');
check('未闭合小结块被剥离', r8 === 'x');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
