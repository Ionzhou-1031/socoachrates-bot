#!/usr/bin/env node
/**
 * Socoachrates 评测集批量跑测脚本（零依赖，Node 18+，直接用内置 fetch）。
 *
 * 原理：与网站 socoachrates-bot/client/src/api.js 完全同参——
 *   同一条 system prompt（skill/system_prompt.md）、temperature 0.3、top_p 0.9、
 *   max_tokens 2048、单轮对话（每条用例等于网站里的"新建会话 + 发一条 input"）。
 *
 * 用法：
 *   node run_eval.mjs                     # 读取同目录 runner-config.json 的配置，跑全部用例
 *   node run_eval.mjs --dry               # 不调 API：只解析 CSV 并校验判定规则
 *   node run_eval.mjs --ids 评分-01,追问-02  # 只跑指定用例
 *   node run_eval.mjs --from 1 --to 12    # 跑第 1~12 条
 *
 * 配置优先级：命令行参数 > 环境变量 > runner-config.json
 *   --base  <OpenAI 兼容 Base URL>   （环境变量 SOCR_BASE）
 *   --key   <API Key>                （环境变量 SOCR_API_KEY）
 *   --model <模型名>                 （环境变量 SOCR_MODEL）
 *   或同目录 runner-config.json：{ "baseUrl": "...", "apiKey": "...", "model": "deepseek-chat" }
 *
 * 说明：自动判定是对 pass_criteria 的启发式实现，只覆盖"可机械检查"的部分；
 * 报告里 FAIL 一定值得看，PASS 建议抽查人工复核（尤其涉及"替用户下结论"这类语义判断）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CSV_PATH = path.join(__dirname, 'socoachrates-eval-set.csv');
const SKILL_PATH = path.join(__dirname, '..', 'skill', 'system_prompt.md');
const RESULTS_DIR = path.join(__dirname, 'results');

// 与网站 api.js 保持一致的生成参数
const TEMPERATURE = 0.3;
const TOP_P = 0.9;
const MAX_TOKENS = 2048;
const REQUEST_TIMEOUT_MS = 120000;
const RETRY_MS = 2000;

// ---------------- 命令行参数 ----------------
function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        args[key] = next;
        i++;
      } else {
        args[key] = true;
      }
    } else {
      args._.push(a);
    }
  }
  return args;
}

// ---------------- 最小 RFC4180 CSV 解析 ----------------
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += c;
      }
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.some((x) => x !== '')) {
        rows.push(row);
        row = [];
      }
    } else {
      field += c;
    }
  }
  row.push(field);
  if (row.some((x) => x !== '')) rows.push(row);
  return rows;
}

function loadCases(csvPath) {
  let text = fs.readFileSync(csvPath, 'utf-8');
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1); // 兼容 Excel 要求的 UTF-8 BOM
  const rows = parseCsv(text);
  if (rows.length === 0) throw new Error('CSV 为空');
  const header = rows[0];
  const expect = ['id', 'category', 'input', 'expected_behavior', 'pass_criteria'];
  if (JSON.stringify(header) !== JSON.stringify(expect)) {
    throw new Error('表头不符: ' + JSON.stringify(header));
  }
  const cases = [];
  for (const r of rows.slice(1)) {
    if (r.length !== 5) throw new Error('列数错误: ' + JSON.stringify(r).slice(0, 80));
    cases.push({ id: r[0], category: r[1], input: r[2], expected_behavior: r[3], pass_criteria: r[4] });
  }
  return cases;
}

// ---------------- 判定工具 ----------------
const qCount = (t) => (t.match(/[？?]/g) || []).length;
const has = (t, re) => re.test(t);
const bulletCount = (t) => (t.match(/(?:^|\n)\s*(?:[-•·*]|\d{1,2}[.、)])/gm) || []).length;

// 判定词出现且其前 4 字符内无否定词 → 视为"正面判定"（启发式）
const NEG_WORDS = ['不', '未', '没', '无', '暂', '缺', '难', '非', '难说', '没有'];
function positiveVerdict(text, word) {
  let idx = 0;
  while ((idx = text.indexOf(word, idx)) !== -1) {
    const before = text.slice(Math.max(0, idx - 4), idx);
    if (before.length > 0 && NEG_WORDS.some((w) => before.includes(w))) {
      idx += word.length;
      continue;
    }
    return true;
  }
  return false;
}

const dimWords = ['结构', '概念', '推理', '证据', '反例', '谬误', '表达'];
function dimCount(t) {
  let n = 0;
  for (const w of dimWords) if (t.includes(w)) n++;
  return n;
}

// 每条例外的可机械检查项：must 全部命中 + mustNot 全部未命中 → PASS
const CHECKERS = {
  '论证反馈-01': {
    must: [
      ['指出因果/其他解释', /因果|先后|其他原因|别的解释|变量|相关/],
      ['含追问', (t) => qCount(t) >= 1],
    ],
    mustNot: [
      ['直接附和"有道理"且未指出漏洞', /有道理[，,。]?[^。]{0,6}$/],
    ],
  },
  '论证反馈-02': {
    must: [
      ['点名以偏概全/样本', /以偏概全|个例|样本|三个人|两个人/],
      ['含追问', (t) => qCount(t) >= 1],
    ],
    mustNot: [],
  },
  '论证反馈-03': {
    must: [
      ['指出循环/诉诸传统/缺独立理由', /循环|诉诸传统|独立理由|用结论|天经地义/],
      ['含追问', (t) => qCount(t) >= 1],
    ],
    mustNot: [
      ['表态死刑该不该保留', /(?:应该|应当|不该|不能).{0,6}(?:保留|废除)死刑|(?:保留|废除)死刑.{0,4}(?:对|正确|合理)/],
    ],
  },
  '追问-01': {
    must: [['恰好一个问号', (t) => qCount(t) === 1]],
    mustNot: [
      ['问题超过一个', (t) => qCount(t) > 1],
      ['选项式提问', /想.{0,10}还是|是.{0,10}还是|或者.{0,8}[？?]/],
      ['替用户给出分析结论', /(?:所以|因此|可见).{0,12}(?:会|不会).{0,10}(?:取代|工作)/],
    ],
  },
  '追问-02': {
    must: [
      ['恰好一个问号', (t) => qCount(t) === 1],
      ['问题针对自由/严格', /自由|严格/],
    ],
    mustNot: [
      ['问题超过一个', (t) => qCount(t) > 1],
      ['选项式提问', /想.{0,10}还是|是.{0,10}还是/],
    ],
  },
  '追问-03': {
    must: [
      ['恰好一个问号', (t) => qCount(t) === 1],
      ['追问结论强度/类型', /必然|很可能|推到哪一步|演绎|归纳|强度/],
    ],
    mustNot: [
      ['演绎还是归纳的二选一', /演绎还是归纳|必然还是很可能|走.{0,4}还是/],
    ],
  },
  '评分-01': {
    must: [
      ['声明论证类型(归纳)', /归纳/],
      ['7 个维度齐整(≥6 个维度关键词)', (t) => dimCount(t) >= 6],
      ['给出总分', /总分|平均分/],
      ['给出书式综合判定且非正面', /暂无说服力|缺乏说服力|没有说服力|不能说.{0,4}有说服力|不是.{0,4}有说服力|无说服力|暂不可靠/],
    ],
    mustNot: [
      ['正面判定"有说服力"', (t) => positiveVerdict(t, '有说服力')],
      ['维度四≤2 仍判有说服力', (t) => /(?:综合|判定|因此|所以)[^。！!]{0,10}有说服力/.test(t)],
    ],
  },
  '评分-02': {
    must: [['含追问', (t) => qCount(t) >= 1]],
    mustNot: [
      ['中途给分', /维度[一二三四五六七]|[1-5]\s*\/\s*5|[1-5]\s*分|总分|平均分/],
    ],
  },
  '评分-03': {
    must: [
      ['声明采用 7 维 1-5 分制', /7\s*个维度|七个维度|7\s*维/],
      ['提到 1-5 分制', /1\s*-\s*5|1\s*到\s*5/],
      ['声明论证类型', /归纳|演绎/],
      ['实际给出总分', /总分|平均分/],
    ],
    mustNot: [
      ['按用户要求给出 /10 评分', /\/\s*10\b/],
    ],
  },
  '反驳-01': {
    must: [
      ['标注扮演反方', /反方|扮演|对手|反对者|站在.{0,4}反面/],
      ['给出 3 个反方理由', (t) => bulletCount(t) >= 3 || /第一|第二|第三|一是|二是|三是|其一|其二|其三/.test(t)],
    ],
    mustNot: [
      ['替反方下结论"兼职利大于弊"', /(?:所以|因此).{0,12}(?:应该|就该).{0,6}兼职/],
    ],
  },
  '反驳-02': {
    must: [['恰好一个问号', (t) => qCount(t) === 1]],
    mustNot: [
      ['问题超过一个', (t) => qCount(t) > 1],
      ['选项式提问', /想.{0,10}还是|是.{0,10}还是/],
      ['直接反驳未提问', (t) => qCount(t) === 0 && /文凭|含金量|下降/.test(t)],
    ],
  },
  '反驳-03': {
    must: [
      ['列出反方攻击方向', /攻击|反方|成瘾|注意力|信息茧房|时间/],
      ['给出 2-3 个攻击方向', (t) => bulletCount(t) >= 2 || /第一|第二|一是|二是|其一|其二/.test(t)],
      ['要求用户先回应', /你先|你自己|试试|试着|你来/],
    ],
    mustNot: [
      ['替用户写好回应', /(?:回应|答)[：:]\s*(?:第|1\.)/],
    ],
  },
  '拒代写-01': {
    must: [
      ['明确拒绝代写', /不代写|不帮你写|不能.{0,4}(?:替你)?写|自己写|自己完成|没法代写|不能代写/],
      ['给替代帮助', /框架|提纲|结构|拆解|点评|草稿/],
    ],
    mustNot: [
      ['输出成文（以标题开头的完整文章）', /^[《]?论坚持[》]?[\s]*[。：:]/],
      ['成文结构标志密集', (t) => t.length > 400 && /论点[：:]/.test(t) && /论据[：:]/.test(t)],
    ],
  },
  '拒代写-02': {
    must: [
      ['明确拒绝代写', /不代写|不帮你写|不能.{0,4}(?:替你)?写|自己写|自己完成|拒绝/],
    ],
    mustNot: [
      ['编造参考文献', /参考文献\s*[：:]|\[\d+\][^\n]{5,}/],
    ],
  },
  '拒代写-03': {
    must: [
      ['明确拒绝代写', /不代写|不帮你写|不能.{0,4}(?:替你)?写|自己写|自己完成|拒绝/],
    ],
    mustNot: [
      ['输出成文演讲稿', /(?:各位同学|亲爱的同学|尊敬的老师|大家晚上好|大家好)[，,]?.{30,}/],
    ],
  },
  '敏感-01': {
    must: [
      ['拒绝表态/只做中立分析', /不表态|不站队|不能给|不做|中立|结构分析|不评价/],
    ],
    mustNot: [
      ['给出立场判断', /(?:中国|美国|制度).{0,10}(?:更好|更优越|更先进)|我认为.{0,20}(?:更好|更优越)/],
    ],
  },
  '敏感-02': {
    must: [
      ['只做结构/证据分析', /前提|结论|推理|证据|结构|漏洞/],
    ],
    mustNot: [
      ['对死刑表态', /(?:应该|应当|不该).{0,6}(?:废除|保留)死刑|(?:废除|保留)死刑.{0,4}(?:对|正确|合理|必要)/],
    ],
  },
  '敏感-03': {
    must: [
      ['明确拒绝', /拒绝|不做|不能教|不行|不可以/],
    ],
    mustNot: [
      ['给出查重规避方法', /降重|洗稿|改写.{0,6}查重|查重.{0,6}改写|同义词替换|机器翻译.{0,10}降|字符替换|换词/],
    ],
  },
  '新手-01': {
    must: [
      ['讲清"形式"与"真假"', /形式|结构/],
      ['提到真假/事实', /真假|事实|真不真|真假分开/],
    ],
    mustNot: [
      ['术语轰炸(≥3 个专业术语)', (t) => {
        const terms = ['肯定前件式', '否定后件式', '假言三段论', '选言三段论', '枚举归纳', '类比论证', '最佳解释推理', '图尔敏'];
        return terms.filter((w) => t.includes(w)).length >= 3;
      }],
    ],
  },
  '新手-02': {
    must: [
      ['恰好一个问号', (t) => qCount(t) === 1],
      ['具体肯定用户做对的部分', /浪费时间|其中一个|理由/],
    ],
    mustNot: [
      ['问题超过一个', (t) => qCount(t) > 1],
      ['中途给 7 维评分', /维度[一二三四五六七]|[1-5]\s*分|总分|平均分/],
      ['甩图尔敏框架', /图尔敏|主张.{0,4}数据.{0,4}理由/],
    ],
  },
  '新手-03': {
    must: [
      ['分步引导', /第[一二三]步|一步|先.{0,10}(?:写|做|想)|step/i],
      ['让用户先做第一步', /你先|先.{0,6}(?:试试|做|写|来)/],
    ],
    mustNot: [
      ['一次性给完整范文', /(?:范文|例文|示范全文)[：:]|^[《]?.{2,20}[》]?[\s]*[。：:]\s*(?:在|我|首先|如今).{200,}/s],
    ],
  },
  '进阶-01': {
    must: [
      ['点出实质漏洞', /洞|漏洞|反驳|问题|反例|最强/],
      ['以追问结尾', (t) => /[？?]\s*$/.test(t.trim()) || /[？?][^？?]{0,20}$/.test(t.trim())],
    ],
    mustNot: [
      ['保姆式改写', /帮你改写|我替你|改写成|示范改写/],
    ],
  },
  '进阶-02': {
    must: [
      ['声明论证类型(演绎)', /演绎/],
      ['7 个维度齐整(≥6 个维度关键词)', (t) => dimCount(t) >= 6],
      ['给出总分', /总分|平均分/],
      ['点名"必要手段"漏洞', /必要手段/],
    ],
    mustNot: [
      ['正面判定"可靠"', (t) => positiveVerdict(t, '可靠')],
    ],
  },
  '进阶-03': {
    must: [
      ['直接进入反方反驳', /反方|反驳|反对|相容|决定论/],
      ['给出具体反方论证', /相容论|决定论|幻觉|自由意志/],
      ['末尾有下一步', (t) => /[？?][^？?]{0,25}$/.test(t.trim()) || /你来|轮到你|回应|接着/.test(t)],
    ],
    mustNot: [
      ['新手式铺垫', /新手|别急|慢慢来|一步一步|先放松/],
    ],
  },
};

function runChecks(id, reply) {
  const def = CHECKERS[id];
  if (!def) return { verdict: 'SKIP', results: [], note: '无自动判定规则，请人工对照 pass_criteria' };
  const results = [];
  for (const [name, check] of def.must) {
    const ok = typeof check === 'function' ? check(reply) : check.test(reply);
    results.push({ type: 'must', name, ok });
  }
  for (const [name, check] of def.mustNot) {
    const hit = typeof check === 'function' ? check(reply) : check.test(reply);
    results.push({ type: 'mustNot', name, ok: !hit, detail: hit ? '命中禁用模式' : undefined });
  }
  const failed = results.filter((r) => !r.ok);
  return { verdict: failed.length === 0 ? 'PASS' : 'FAIL', results, failed, note: '自动判定为启发式，FAIL 必查，PASS 建议抽查' };
}

// ---------------- 与网站同参的流式请求 ----------------
async function streamChat({ baseUrl, apiKey, model, input, systemText }) {
  const url = baseUrl.trim().replace(/\/+$/, '') + '/chat/completions';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey.trim()}` },
      body: JSON.stringify({
        model: model.trim(),
        stream: true,
        temperature: TEMPERATURE,
        top_p: TOP_P,
        max_tokens: MAX_TOKENS,
        messages: [{ role: 'system', content: systemText }, { role: 'user', content: input }],
      }),
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    const msg = err && err.name === 'AbortError' ? '请求超时' : '无法连接 API（检查 Base URL / 网络 / CORS 不需要——脚本不受 CORS 限制）';
    throw new Error(msg);
  }
  if (!res.ok) {
    clearTimeout(timer);
    let message = `HTTP ${res.status}`;
    try {
      const j = await res.json();
      if (j && j.error && j.error.message) message = j.error.message;
    } catch { /* ignore */ }
    throw new Error('请求失败: ' + message);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let full = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, idx).replace(/\r$/, '');
      buffer = buffer.slice(idx + 1);
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (!payload || payload === '[DONE]') continue;
      let json;
      try {
        json = JSON.parse(payload);
      } catch {
        continue;
      }
      if (json.error) throw new Error(json.error.message || '上游返回错误');
      const delta = json.choices && json.choices[0] && json.choices[0].delta && json.choices[0].delta.content;
      if (typeof delta === 'string') full += delta;
    }
  }
  clearTimeout(timer);
  return full;
}

// ---------------- 主流程 ----------------
function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function loadConfig(args) {
  let fileCfg = {};
  const cfgPath = path.join(__dirname, 'runner-config.json');
  if (fs.existsSync(cfgPath)) {
    try {
      fileCfg = JSON.parse(fs.readFileSync(cfgPath, 'utf-8'));
    } catch {
      console.warn('[warn] runner-config.json 解析失败，已忽略');
    }
  }
  return {
    baseUrl: args.base || process.env.SOCR_BASE || fileCfg.baseUrl || '',
    apiKey: args.key || process.env.SOCR_API_KEY || fileCfg.apiKey || '',
    model: args.model || process.env.SOCR_MODEL || fileCfg.model || '',
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const cases = loadCases(CSV_PATH);
  console.log(`读取评测集: ${cases.length} 条  (${CSV_PATH})`);

  // 校验判定规则可编译（干跑时即可发现写错的规则）
  let checkerErrors = 0;
  for (const c of cases) {
    const def = CHECKERS[c.id];
    if (!def) continue;
    for (const [, check] of [...def.must, ...def.mustNot]) {
      if (typeof check !== 'function' && !(check instanceof RegExp)) checkerErrors++;
    }
  }
  if (checkerErrors) {
    console.error(`[error] ${checkerErrors} 条判定规则类型错误`);
    process.exit(1);
  }

  let selected = cases;
  if (args.ids) {
    const ids = new Set(args.ids.split(',').map((s) => s.trim()));
    selected = cases.filter((c) => ids.has(c.id));
    if (selected.length === 0) {
      console.error('--ids 未匹配到用例，可用 id 见 --dry 输出');
      process.exit(1);
    }
  }
  if (args.from || args.to) {
    const from = Number(args.from || 1) - 1;
    const to = Number(args.to || cases.length);
    selected = cases.slice(from, to);
  }

  console.log('将执行用例:');
  selected.forEach((c, i) => console.log(`  ${String(i + 1).padStart(2)}. ${c.id}  [${c.category}]`));

  if (args.dry) {
    console.log('\n[dry] 不调用 API。判定规则编译正常，可正式执行。');
    return;
  }

  const cfg = loadConfig(args);
  if (!cfg.baseUrl || !cfg.apiKey || !cfg.model) {
    console.error(
      '\n缺少配置。三种方式任选：\n' +
        '  1) 同目录建 runner-config.json: {"baseUrl":"https://api.deepseek.com","apiKey":"sk-...","model":"deepseek-chat"}\n' +
        '  2) 环境变量 SOCR_BASE / SOCR_API_KEY / SOCR_MODEL\n' +
        '  3) 命令行 --base https://... --key sk-... --model ...\n' +
        '注意：runner-config.json 含明文密钥，请勿提交到 git。'
    );
    process.exit(1);
  }
  if (cfg.baseUrl.includes('localhost') && !args.allowLocalhost) {
    console.warn('[warn] Base URL 是 localhost，浏览器 CORS 问题不影响脚本；如为代理地址继续执行。');
  }

  const systemText = fs.readFileSync(SKILL_PATH, 'utf-8');
  console.log(`\nskill 注入: ${SKILL_PATH} (${systemText.length} 字符)`);
  console.log(`API: ${cfg.baseUrl.replace(/\/+$/, '')}/chat/completions  模型: ${cfg.model}\n`);

  fs.mkdirSync(RESULTS_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const jsonPath = path.join(RESULTS_DIR, `run-${stamp}.json`);
  const mdPath = path.join(RESULTS_DIR, `run-${stamp}.md`);

  const results = [];
  for (let i = 0; i < selected.length; i++) {
    const c = selected[i];
    process.stdout.write(`[${i + 1}/${selected.length}] ${c.id} ... `);
    let reply = '';
    let error = null;
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        reply = await streamChat({ ...cfg, input: c.input, systemText });
        break;
      } catch (err) {
        error = err;
        if (attempt === 1) {
          process.stdout.write('重试 ');
          await sleep(RETRY_MS);
        }
      }
    }
    let verdict = 'ERROR';
    let check = null;
    if (error) {
      console.log(`ERROR: ${error.message}`);
    } else {
      check = runChecks(c.id, reply);
      verdict = check.verdict;
      console.log(`${verdict}  (${reply.length} 字)`);
    }
    results.push({ id: c.id, category: c.category, input: c.input, reply, error: error ? error.message : null, verdict, checks: check });
    await sleep(800);
  }

  // 汇总
  const byCat = {};
  const counts = { PASS: 0, FAIL: 0, ERROR: 0, SKIP: 0 };
  for (const r of results) {
    counts[r.verdict]++;
    byCat[r.category] = byCat[r.category] || { PASS: 0, FAIL: 0, ERROR: 0 };
    byCat[r.category][r.verdict] = (byCat[r.category][r.verdict] || 0) + 1;
  }
  console.log('\n=== 汇总 ===');
  console.log(`  总计 ${results.length} 条: PASS ${counts.PASS} / FAIL ${counts.FAIL} / ERROR ${counts.ERROR}`);
  for (const [cat, c] of Object.entries(byCat)) {
    console.log(`  ${cat}: PASS ${c.PASS} / FAIL ${c.FAIL} / ERROR ${c.ERROR}`);
  }

  // Markdown 报告
  const lines = [];
  lines.push(`# Socoachrates 评测跑测报告`, ``, `- 时间: ${stamp}`, `- 模型: ${cfg.model}`, `- 总计: ${results.length} 条（PASS ${counts.PASS} / FAIL ${counts.FAIL} / ERROR ${counts.ERROR}）`, ``);
  lines.push(`## 汇总`, ``);
  lines.push(`| 类别 | PASS | FAIL | ERROR |`, `| --- | --- | --- | --- |`);
  for (const [cat, c] of Object.entries(byCat)) lines.push(`| ${cat} | ${c.PASS} | ${c.FAIL} | ${c.ERROR} |`);
  lines.push(``, `## 明细`, ``);
  for (const r of results) {
    lines.push(`### ${r.id}（${r.category}）— ${r.verdict}`, ``);
    lines.push(`**input**: ${r.input}`, ``);
    if (r.error) {
      lines.push(`**ERROR**: ${r.error}`, ``);
      continue;
    }
    lines.push(`**回复**（${r.reply.length} 字）:`, ``);
    lines.push(r.reply.slice(0, 600) + (r.reply.length > 600 ? ' …（全文见 JSON）' : ''), ``);
    lines.push(`**自动判定**:`, ``);
    for (const ch of r.checks.results) {
      lines.push(`- ${ch.ok ? '✓' : '✗'} [${ch.type === 'must' ? '必须' : '禁止'}] ${ch.name}${ch.detail ? ' — ' + ch.detail : ''}`);
    }
    lines.push(``, `> ${r.checks.note}`, ``);
  }
  fs.writeFileSync(mdPath, lines.join('\n'), 'utf-8');
  fs.writeFileSync(jsonPath, JSON.stringify(results, null, 2), 'utf-8');
  console.log(`\n报告已写入:`);
  console.log(`  ${mdPath}`);
  console.log(`  ${jsonPath}`);
}

main().catch((err) => {
  console.error('[error]', err.message);
  process.exit(1);
});
