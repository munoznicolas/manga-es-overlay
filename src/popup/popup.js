import { listAvailableModels, DEFAULT_MODEL, DEFAULT_SOURCE_LANGUAGE } from '../gemini.js';
import {
  listPoolModels,
  normalizePoolUrl,
  DEFAULT_POOL_URL,
  DEFAULT_POOL_MODEL
} from '../pool.js';

const providerGeminiBtn = document.getElementById('provider-gemini-btn');
const providerPoolBtn = document.getElementById('provider-pool-btn');
const geminiFields = document.getElementById('gemini-fields');
const poolFields = document.getElementById('pool-fields');
const apiKeyInput = document.getElementById('api-key');
const poolUrlInput = document.getElementById('pool-url');
const sourceLanguageSelect = document.getElementById('source-language');
const langBadge = document.getElementById('lang-badge');
const modelSelect = document.getElementById('model');
const refreshModelsBtn = document.getElementById('refresh-models-btn');
const includeSfxCheckbox = document.getElementById('include-sfx');
const saveBtn = document.getElementById('save-btn');
const translateBtn = document.getElementById('translate-btn');
const sidepanelBtn = document.getElementById('sidepanel-btn');
const clearBtn = document.getElementById('clear-btn');
const statusEl = document.getElementById('status');

const RETIRED_MODELS = new Set(['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.5-pro']);
const DEFAULT_GEMINI_MODELS = [
  { id: 'gemini-3.8-flash', label: 'gemini-3.8-flash (Recommended)' },
  { id: 'gemini-3.5-flash-lite', label: 'gemini-3.5-flash-lite (Fast / Lite)' },
  { id: 'gemini-3.8-flash-lite', label: 'gemini-3.8-flash-lite' }
];

let activeProvider = 'gemini';
let geminiModel = DEFAULT_MODEL;
let poolModel = DEFAULT_POOL_MODEL;
let cachedGeminiModels = DEFAULT_GEMINI_MODELS;
let cachedPoolModels = [{ id: DEFAULT_POOL_MODEL, label: DEFAULT_POOL_MODEL }];

function updateLangBadge(code) {
  const short = (code || DEFAULT_SOURCE_LANGUAGE).toUpperCase();
  langBadge.textContent = `${short} → ES`;
}

function setStatus(text, tone = '') {
  statusEl.textContent = text;
  statusEl.className = `status ${tone}`.trim();
}

function populateModelSelect(models, preferredModel) {
  const list = models.length ? models : [{ id: preferredModel, label: preferredModel }];
  modelSelect.innerHTML = '';
  for (const m of list) {
    const opt = document.createElement('option');
    opt.value = m.id;
    opt.textContent = m.label;
    modelSelect.appendChild(opt);
  }

  if (preferredModel && !list.some((m) => m.id === preferredModel)) {
    const opt = document.createElement('option');
    opt.value = preferredModel;
    opt.textContent = preferredModel;
    modelSelect.prepend(opt);
  }

  modelSelect.value = preferredModel || list[0].id;
}

function syncCurrentModelToState() {
  if (!modelSelect.value) return;
  if (activeProvider === 'pool') {
    poolModel = modelSelect.value;
  } else {
    geminiModel = modelSelect.value;
  }
}

function renderProviderState(provider) {
  activeProvider = provider === 'pool' ? 'pool' : 'gemini';
  const isPool = activeProvider === 'pool';

  providerGeminiBtn.classList.toggle('active', !isPool);
  providerGeminiBtn.setAttribute('aria-checked', String(!isPool));
  providerPoolBtn.classList.toggle('active', isPool);
  providerPoolBtn.setAttribute('aria-checked', String(isPool));

  geminiFields.hidden = isPool;
  poolFields.hidden = !isPool;

  if (isPool) {
    populateModelSelect(cachedPoolModels, poolModel || DEFAULT_POOL_MODEL);
  } else {
    populateModelSelect(cachedGeminiModels, geminiModel || DEFAULT_MODEL);
  }
}

async function refreshPoolModels(preferredModel, silent = false) {
  let normalizedUrl;
  try {
    normalizedUrl = normalizePoolUrl(poolUrlInput.value);
  } catch (err) {
    if (!silent) {
      setStatus(err.message, 'error');
      poolUrlInput.focus();
    }
    return;
  }

  poolUrlInput.value = normalizedUrl;
  refreshModelsBtn.disabled = true;
  if (!silent) setStatus('Checking pool server...');

  try {
    const models = await listPoolModels(normalizedUrl);
    if (models.length === 0) {
      if (!silent) setStatus('Connected, but no models are listed on the pool server.', 'error');
      return;
    }

    cachedPoolModels = models;
    const chosen = preferredModel && models.some((m) => m.id === preferredModel)
      ? preferredModel
      : models[0].id;
    poolModel = chosen;
    if (activeProvider === 'pool') {
      populateModelSelect(cachedPoolModels, poolModel);
    }
    await chrome.storage.local.set({ poolUrl: normalizedUrl, poolModel });
    if (!silent) {
      const noun = models.length === 1 ? 'model' : 'models';
      setStatus(`Connected · ${models.length} ${noun} available`, 'success');
    }
  } catch (err) {
    if (!silent) setStatus(err.message || 'Could not reach pool server.', 'error');
  } finally {
    refreshModelsBtn.disabled = false;
  }
}

async function refreshGeminiModels(preferredModel, silent = false) {
  const apiKey = apiKeyInput.value.trim();
  if (!apiKey) {
    if (!silent) setStatus('Enter your API key first to load available models.', 'error');
    return;
  }

  refreshModelsBtn.disabled = true;
  if (!silent) setStatus('Loading available Gemini models...');

  try {
    const models = await listAvailableModels(apiKey);
    if (models.length === 0) {
      if (!silent) setStatus('No Gemini models found for this API key.', 'error');
      return;
    }

    cachedGeminiModels = models;
    const chosen = RETIRED_MODELS.has(preferredModel) ? '' : preferredModel;
    geminiModel = chosen && models.some((m) => m.id === chosen) ? chosen : models[0].id;
    if (activeProvider === 'gemini') {
      populateModelSelect(cachedGeminiModels, geminiModel);
    }
    await chrome.storage.local.set({ model: geminiModel });
    if (!silent) setStatus(`Loaded ${models.length} available models.`, 'success');
  } catch (err) {
    if (!silent) setStatus(err.message || 'Could not load models.', 'error');
  } finally {
    refreshModelsBtn.disabled = false;
  }
}

async function refreshModels(preferredModel, silent = false) {
  if (activeProvider === 'pool') {
    await refreshPoolModels(preferredModel, silent);
  } else {
    await refreshGeminiModels(preferredModel, silent);
  }
}

async function saveCurrentSettings({ requireValid = true } = {}) {
  syncCurrentModelToState();

  const payload = {
    provider: activeProvider,
    apiKey: apiKeyInput.value.trim(),
    model: geminiModel || DEFAULT_MODEL,
    poolModel: poolModel || DEFAULT_POOL_MODEL,
    sourceLanguage: sourceLanguageSelect.value,
    includeSfx: includeSfxCheckbox.checked
  };

  if (activeProvider === 'pool') {
    try {
      const normalizedUrl = normalizePoolUrl(poolUrlInput.value);
      poolUrlInput.value = normalizedUrl;
      payload.poolUrl = normalizedUrl;
    } catch (err) {
      if (requireValid) {
        setStatus(err.message, 'error');
        poolUrlInput.focus();
        return null;
      }
      payload.poolUrl = poolUrlInput.value.trim() || DEFAULT_POOL_URL;
    }
  } else {
    payload.poolUrl = poolUrlInput.value.trim() || DEFAULT_POOL_URL;
    if (requireValid && !payload.apiKey) {
      setStatus('Add your Google AI Studio API key below first.', 'error');
      apiKeyInput.focus();
      return null;
    }
  }

  await chrome.storage.local.set(payload);
  return payload;
}

async function loadSettings() {
  const {
    provider = 'gemini',
    apiKey = '',
    model = DEFAULT_MODEL,
    poolUrl = DEFAULT_POOL_URL,
    poolModel: storedPoolModel = DEFAULT_POOL_MODEL,
    sourceLanguage = DEFAULT_SOURCE_LANGUAGE,
    includeSfx = false
  } = await chrome.storage.local.get([
    'provider',
    'apiKey',
    'model',
    'poolUrl',
    'poolModel',
    'sourceLanguage',
    'includeSfx'
  ]);

  apiKeyInput.value = apiKey;
  poolUrlInput.value = poolUrl || DEFAULT_POOL_URL;
  sourceLanguageSelect.value = sourceLanguage;
  updateLangBadge(sourceLanguage);
  includeSfxCheckbox.checked = Boolean(includeSfx);

  geminiModel = RETIRED_MODELS.has(model) ? DEFAULT_MODEL : model;
  poolModel = storedPoolModel || DEFAULT_POOL_MODEL;
  cachedPoolModels = [{ id: poolModel, label: poolModel }];

  if (RETIRED_MODELS.has(model)) {
    await chrome.storage.local.set({ model: geminiModel });
  }

  renderProviderState(provider);

  if (activeProvider === 'pool') {
    await refreshPoolModels(poolModel, true);
  } else if (apiKey.trim()) {
    await refreshGeminiModels(geminiModel, true);
  }
}

async function switchProvider(nextProvider) {
  if (nextProvider === activeProvider) return;
  syncCurrentModelToState();
  setStatus('');
  renderProviderState(nextProvider);
  await chrome.storage.local.set({
    provider: activeProvider,
    model: geminiModel,
    poolModel
  });
}

providerGeminiBtn.addEventListener('click', () => switchProvider('gemini'));
providerPoolBtn.addEventListener('click', () => switchProvider('pool'));

modelSelect.addEventListener('change', async () => {
  syncCurrentModelToState();
  await chrome.storage.local.set(
    activeProvider === 'pool' ? { poolModel } : { model: geminiModel }
  );
});

sourceLanguageSelect.addEventListener('change', async () => {
  updateLangBadge(sourceLanguageSelect.value);
  await chrome.storage.local.set({ sourceLanguage: sourceLanguageSelect.value });
});

refreshModelsBtn.addEventListener('click', async () => {
  await refreshModels(modelSelect.value, false);
});

saveBtn.addEventListener('click', async () => {
  const saved = await saveCurrentSettings({ requireValid: true });
  if (!saved) return;

  if (activeProvider === 'pool') {
    await refreshPoolModels(poolModel, false);
  } else {
    if (saved.apiKey) {
      await refreshGeminiModels(geminiModel, true);
    }
    setStatus('Settings saved locally.', 'success');
  }
});

translateBtn.addEventListener('click', async () => {
  const saved = await saveCurrentSettings({ requireValid: true });
  if (!saved) return;

  translateBtn.disabled = true;
  setStatus('Capturing and translating...');

  try {
    const response = await chrome.runtime.sendMessage({ type: 'TRANSLATE_IN_PAGE' });
    if (response?.ok) {
      setStatus(`Translated ${response.count} text regions.`, 'success');
      window.close();
      return;
    }

    setStatus(response?.error || 'Translation failed.', 'error');
  } catch (err) {
    setStatus(err.message || 'Could not reach background worker.', 'error');
  } finally {
    translateBtn.disabled = false;
  }
});

sidepanelBtn.addEventListener('click', async () => {
  try {
    const currentWindow = await chrome.windows.getCurrent();
    await chrome.sidePanel.open({ windowId: currentWindow.id });
    window.close();
  } catch (err) {
    setStatus(err.message || 'Could not open Side Panel.', 'error');
  }
});

clearBtn.addEventListener('click', async () => {
  try {
    await chrome.runtime.sendMessage({ type: 'CLEAR_OVERLAY' });
    setStatus('Overlay and page cache cleared.');
  } catch (err) {
    setStatus(err.message || 'Could not clear overlay.', 'error');
  }
});

loadSettings();
