import { useRef, useState } from 'react';

export default function SettingsModal({ settings, onSave, onClose }) {
  const baseRef = useRef(null);
  const keyRef = useRef(null);
  const modelRef = useRef(null);
  const [showKey, setShowKey] = useState(false);
  const [error, setError] = useState('');

  // 保存时直接从 DOM 读值：浏览器/密码管理器自动填充的内容也能拿到，
  // 不依赖 React 状态，避免"填了但保存键无效"的问题
  const save = () => {
    const baseUrl = baseRef.current.value.trim();
    const apiKey = keyRef.current.value.trim();
    const model = modelRef.current.value.trim();

    const missing = [];
    if (!baseUrl) missing.push('Base URL');
    if (!apiKey) missing.push('API Key');
    if (!model) missing.push('模型名');
    if (missing.length > 0) {
      setError(`请填写：${missing.join('、')}`);
      return;
    }
    if (!/^https?:\/\//i.test(baseUrl)) {
      setError('Base URL 需要以 http(s):// 开头，例如 https://api.deepseek.com/v1');
      return;
    }
    setError('');
    onSave({ baseUrl, apiKey, model });
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>设置</h2>
          <button className="modal-close" onClick={onClose}>✕</button>
        </div>

        <div className="mode-desc intro">
          填写你的 <strong>OpenAI 兼容 API</strong>（DeepSeek、Moonshot、OpenAI 等均可）。密钥只保存在本浏览器
          localStorage，直接由你的浏览器向该接口发起请求，不经过任何服务器。
        </div>

        <div className="custom-fields">
          <label>
            Base URL
            <input
              ref={baseRef}
              defaultValue={settings.baseUrl || ''}
              placeholder="https://api.deepseek.com/v1"
            />
          </label>
          <label>
            API Key
            <div className="key-row">
              <input
                ref={keyRef}
                type={showKey ? 'text' : 'password'}
                defaultValue={settings.apiKey || ''}
                placeholder="sk-..."
                autoComplete="off"
              />
              <button type="button" className="key-toggle" onClick={() => setShowKey(!showKey)}>
                {showKey ? '隐藏' : '显示'}
              </button>
            </div>
          </label>
          <label>
            模型名
            <input
              ref={modelRef}
              defaultValue={settings.model || ''}
              placeholder="deepseek-chat"
            />
          </label>
        </div>

        <div className="cors-note">
          注意：若该服务商不允许浏览器跨域直连（CORS），请求会失败——此时需要换用允许浏览器调用的接口。
        </div>

        <div className="eval-note">
          欢迎将对话导出后发送到 userzhou1031@gmail.com，您的评测是开发者改进网站的重要资源。
        </div>

        {error && <div className="save-error">⚠️ {error}</div>}

        <div className="modal-foot">
          <button className="btn-cancel" onClick={onClose}>
            取消
          </button>
          <button className="btn-primary" onClick={save}>
            保存
          </button>
        </div>
      </div>
    </div>
  );
}
