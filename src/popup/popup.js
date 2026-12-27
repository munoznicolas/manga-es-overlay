import {
  listAvailableModels,
  listLocalModels,
  DEFAULT_PROVIDER,
  DEFAULT_MODEL,
  DEFAULT_LOCAL_URL,
  DEFAULT_LOCAL_MODEL,
  DEFAULT_SOURCE_LANGUAGE
} from '../gemini.js';

const providerSelect = document.getElementById('provider');
const apiKeyField = document.getElementById('api-key-field');
const localUrlField = document.getElementById('local-url-field');
const apiKeyInput = document.getElementById('api-key');
const localUrlInput = document.getElementById('local-url');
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

function updateLangBadge(code) {
  const short = (code || DEFAULT_SOURCE_LANGUAGE).toUpperCase();
  langBadge.textContent = `${short} → ES`;
}

function setStatus(text, tone = '') {
  statusEl.textContent = text;
  statusEl.className = `status ${tone}`.trim();
}

function populateModelSelect(models, preferredModel) {
  if (!models.length) return;

  modelSelect.innerHTML = '';
  for (const m of models) {
    const opt = document.createElement('option');
    opt.value = m.id;
    opt.textContent = m.label;
    modelSelect.appendChild(opt);
  }

  const hasPreferred = preferredModel && models.some((m) => m.id === preferredModel);
  modelSelect.value = hasPreferred ? preferredModel : models[0].id;
}

function syncProviderUI() {
  const isLocal = providerSelect.value === 'local';
  apiKeyField.style.display = isLocal ? 'none' : '';
  localUrlField.style.display = isLocal ? '' : 'none';
}

function getCurrentSettingsPayload() {
  return {
    provider: providerSelect.value,
    apiKey: apiKeyInput.value.trim(),
    localUrl: localUrlInput.value.trim() || DEFAULT_LOCAL_URL,
    model: modelSelect.value,
    sourceLanguage: sourceLanguageSelect.value,
    includeSfx: includeSfxCheckbox.checked
  };
}

async function refreshModels(preferredModel, silent = false) {
  const isLocal = providerSelect.value === 'local';
  const apiKey = apiKeyInput.value.trim();
  const localUrl = localUrlInput.value.trim() || DEFAULT_LOCAL_URL;

  if (!isLocal && !apiKey) {
    if (!silent) setStatus('Enter your API key first to load available models.', 'error');
    return;
  }

  refreshModelsBtn.disabled = true;
  if (!silent) setStatus(isLocal ? 'Loading local models...' : 'Loading available Gemini models...');

  try {
    const models = isLocal ? await listLocalModels(localUrl) : await listAvailableModels(apiKey);
    if (models.length === 0) {
      if (!silent) setStatus('No models found for this provider.', 'error');
      return;
    }

    const chosen = RETIRED_MODELS.has(preferredModel) ? '' : preferredModel;
    populateModelSelect(models, chosen);
    await chrome.storage.local.set({ model: modelSelect.value });
    if (!silent) setStatus(`Loaded ${models.length} available models.`, 'success');
  } catch (err) {
    if (!silent) setStatus(err.message || 'Could not load models.', 'error');
  } finally {
    refreshModelsBtn.disabled = false;
  }
}

async function loadSettings() {
  const {
    provider = DEFAULT_PROVIDER,
    apiKey = '',
    localUrl = DEFAULT_LOCAL_URL,
    model = DEFAULT_MODEL,
    sourceLanguage = DEFAULT_SOURCE_LANGUAGE,
    includeSfx = false
  } = await chrome.storage.local.get([
    'provider',
    'apiKey',
    'localUrl',
    'model',
    'sourceLanguage',
    'includeSfx'
  ]);

  providerSelect.value = provider === 'local' ? 'local' : DEFAULT_PROVIDER;
  apiKeyInput.value = apiKey;
  localUrlInput.value = localUrl || DEFAULT_LOCAL_URL;
  sourceLanguageSelect.value = sourceLanguage;
  updateLangBadge(sourceLanguage);
  includeSfxCheckbox.checked = Boolean(includeSfx);
  syncProviderUI();

  const fallbackModel = providerSelect.value === 'local' ? DEFAULT_LOCAL_MODEL : DEFAULT_MODEL;
  const safeModel = RETIRED_MODELS.has(model) ? fallbackModel : model || fallbackModel;
  if (Array.from(modelSelect.options).some((o) => o.value === safeModel)) {
    modelSelect.value = safeModel;
  } else {
    const opt = document.createElement('option');
    opt.value = safeModel;
    opt.textContent = safeModel;
    modelSelect.prepend(opt);
    modelSelect.value = safeModel;
  }

  if (RETIRED_MODELS.has(model)) {
    await chrome.storage.local.set({ model: safeModel });
  }

  if (providerSelect.value === 'local' || apiKey.trim()) {
    await refreshModels(safeModel, true);
  }
}

providerSelect.addEventListener('change', async () => {
  syncProviderUI();
  const preferred = providerSelect.value === 'local' ? DEFAULT_LOCAL_MODEL : DEFAULT_MODEL;
  await chrome.storage.local.set({ provider: providerSelect.value });
  await refreshModels(preferred, false);
});

sourceLanguageSelect.addEventListener('change', async () => {
  updateLangBadge(sourceLanguageSelect.value);
  await chrome.storage.local.set({ sourceLanguage: sourceLanguageSelect.value });
});

refreshModelsBtn.addEventListener('click', async () => {
  await refreshModels(modelSelect.value, false);
});

saveBtn.addEventListener('click', async () => {
  await chrome.storage.local.set(getCurrentSettingsPayload());
  if (providerSelect.value === 'local' || apiKeyInput.value.trim()) {
    await refreshModels(modelSelect.value, true);
  }
  setStatus('Settings saved locally.', 'success');
});

translateBtn.addEventListener('click', async () => {
  if (providerSelect.value !== 'local' && !apiKeyInput.value.trim()) {
    setStatus('Add your Google AI Studio API key below first.', 'error');
    apiKeyInput.focus();
    return;
  }

  await chrome.storage.local.set(getCurrentSettingsPayload());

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
