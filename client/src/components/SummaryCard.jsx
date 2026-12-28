// 七维评分玫瑰图 + 小结卡片（"结束对话并评分"产物）
const SHORT_NAMES = {
  '前提—结论结构可识别性': '结构',
  '前提/概念清晰度': '概念',
  '推理形式正确性': '推理',
  '前提/证据的真实性与充分性': '证据',
  '对反例与反驳的考虑': '反例',
  '常见谬误识别': '谬误',
  '表达与结构清晰度': '表达',
};

const shortName = (name) => SHORT_NAMES[name] || name.slice(0, 4);

function RadarChart({ dimensions }) {
  const N = Math.max(dimensions.length, 3);
  const size = 250;
  const cx = size / 2;
  const cy = size / 2;
  const R = 88;

  const point = (i, r) => {
    const angle = (Math.PI * 2 * i) / N - Math.PI / 2;
    return [cx + r * Math.cos(angle), cy + r * Math.sin(angle)];
  };
  const polyPoints = (r) =>
    Array.from({ length: N }, (_, i) => point(i, r).map((v) => v.toFixed(1)).join(',')).join(' ');

  const grid = [];
  for (let l = 1; l <= 5; l++) {
    grid.push(
      <polygon
        key={`g${l}`}
        points={polyPoints((R * l) / 5)}
        fill={l === 5 ? 'rgba(95,127,92,0.05)' : 'none'}
        stroke="var(--border)"
        strokeWidth="1"
      />
    );
  }
  const axes = Array.from({ length: N }, (_, i) => {
    const [x, y] = point(i, R);
    return <line key={`a${i}`} x1={cx} y1={cy} x2={x} y2={y} stroke="var(--border)" strokeWidth="1" />;
  });
  const labels = dimensions.map((d, i) => {
    const [x, y] = point(i, R + 24);
    return (
      <text
        key={`t${i}`}
        x={x}
        y={y}
        textAnchor="middle"
        dominantBaseline="middle"
        className="radar-label"
      >
        {shortName(d.name)}
      </text>
    );
  });
  const dataPts = dimensions.map((d, i) => {
    const score = Math.min(5, Math.max(1, d.score));
    return point(i, (R * score) / 5);
  });
  const dataPoints = dataPts.map((p) => p.map((v) => v.toFixed(1)).join(',')).join(' ');
  const dots = dataPts.map(([x, y], i) => (
    <circle key={`d${i}`} cx={x} cy={y} r="3" fill="var(--green)" />
  ));

  return (
    <svg className="radar" viewBox={`0 0 ${size} ${size}`} width="250" height="250" role="img" aria-label="七维评分玫瑰图">
      {grid}
      {axes}
      <polygon points={dataPoints} fill="rgba(95,127,92,0.22)" stroke="var(--green)" strokeWidth="2" />
      {dots}
      {labels}
    </svg>
  );
}

function fmtTime(ts) {
  if (!ts) return '';
  return new Date(ts).toLocaleString('zh-CN', { hour12: false, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export default function SummaryCard({ summary }) {
  const dims = summary.dimensions || [];
  const avg = dims.length ? dims.reduce((s, d) => s + d.score, 0) / dims.length : 0;
  return (
    <div className="summary-card">
      <div className="sc-head">📊 话题小结 · 七维评分</div>
      <div className="sc-body">
        <RadarChart dimensions={dims} />
        <div className="sc-dims">
          {dims.map((d) => (
            <div className="sc-dim" key={d.name}>
              <span className="sc-dim-name">{d.name}</span>
              <span className="sc-dim-score">
                {d.score}
                <i>/5</i>
              </span>
              <span className="sc-dim-reason">{d.reason}</span>
            </div>
          ))}
        </div>
      </div>
      {summary.comment && <p className="sc-comment">评语：{summary.comment}</p>}
      <div className="sc-foot">
        综合 {avg.toFixed(1)}/5 · {fmtTime(summary.createdAt)}
      </div>
    </div>
  );
}
