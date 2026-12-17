import { useState } from 'react';

export default function SettingsModal({ settings, onSave, onClose }) {
  const [form, setForm] = useState({
    baseUrl: settings.baseUrl || '',
    apiKey: settings.apiKey || '',
    model: settings.model || '',
  });
  const [showKey, setShowKey] = useState(false);

  const valid = form.baseUrl.trim() !== '' && form.apiKey.trim() !== '' && form.model.trim() !== '';

  const save = () => {
    if (!valid) return;
    onSave({ baseUrl: form.baseUrl.trim(), apiKey: form.apiKey.trim(), model: form.model.trim() });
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
              value={form.baseUrl}
              placeholder="https://api.deepseek.com/v1"
              onChange={(e) => setForm({ ...form, baseUrl: e.target.value })}
            />
          </label>
          <label>
            API Key
            <div className="key-row">
              <input
                type={showKey ? 'text' : 'password'}
                value={form.apiKey}
                placeholder="sk-..."
                onChange={(e) => setForm({ ...form, apiKey: e.target.value })}
              />
              <button type="button" className="key-toggle" onClick={() => setShowKey(!showKey)}>
                {showKey ? '隐藏' : '显示'}
              </button>
            </div>
          </label>
          <label>
            模型名
            <input
              value={form.model}
              placeholder="deepseek-chat"
              onChange={(e) => setForm({ ...form, model: e.target.value })}
            />
          </label>
        </div>

        <div className="cors-note">
          注意：若该服务商不允许浏览器跨域直连（CORS），请求会失败——此时需要换用允许浏览器调用的接口。
        </div>

        <div className="eval-note">
          欢迎将对话导出后发送到 userzhou1031@gmail.com，您的评测是开发者改进网站的重要资源。
        </div>

        <div className="modal-foot">
          <button className="btn-cancel" onClick={onClose}>
            取消
          </button>
          <button className="btn-primary" disabled={!valid} onClick={save}>
            保存
          </button>
        </div>
      </div>
    </div>
  );
}
