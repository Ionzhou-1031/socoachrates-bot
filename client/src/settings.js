// 用户设置（localStorage）：自己的 OpenAI 兼容 API（纯前端，浏览器直连）。
const KEY = 'socoachrates-settings';

export function defaultSettings() {
  return { baseUrl: '', apiKey: '', model: '' };
}

export function loadSettings() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY));
    const def = defaultSettings();
    if (!raw || typeof raw !== 'object') return def;
    // 兼容旧版结构 { mode, custom: {...} }
    const src = raw.custom && typeof raw.custom === 'object' ? raw.custom : raw;
    return {
      baseUrl: String(src.baseUrl || ''),
      apiKey: String(src.apiKey || ''),
      model: String(src.model || ''),
    };
  } catch {
    return defaultSettings();
  }
}

/** 保存设置；返回是否成功（localStorage 被浏览器禁用时会失败） */
export function saveSettings(settings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
    return true;
  } catch {
    return false;
  }
}

/** 三项都填了才算已配置 API */
export function isConfigured(settings) {
  return Boolean(
    settings && settings.baseUrl.trim() !== '' && settings.apiKey.trim() !== '' && settings.model.trim() !== ''
  );
}
