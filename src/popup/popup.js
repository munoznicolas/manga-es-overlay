import { listAvailableModels, DEFAULT_MODEL, DEFAULT_SOURCE_LANGUAGE } from '../gemini.js';

const apiKeyInput = document.getElementById('api-key');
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

async function refreshModels(preferredModel, silent = false) {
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
    apiKey = '',
    model = DEFAULT_MODEL,
    sourceLanguage = DEFAULT_SOURCE_LANGUAGE,
    includeSfx = false
  } = await chrome.storage.local.get(['apiKey', 'model', 'sourceLanguage', 'includeSfx']);

  apiKeyInput.value = apiKey;
  sourceLanguageSelect.value = sourceLanguage;
  updateLangBadge(sourceLanguage);
  includeSfxCheckbox.checked = Boolean(includeSfx);

  const safeModel = RETIRED_MODELS.has(model) ? DEFAULT_MODEL : model;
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

  if (apiKey.trim()) {
    await refreshModels(safeModel, true);
  }
}

sourceLanguageSelect.addEventListener('change', async () => {
  updateLangBadge(sourceLanguageSelect.value);
  await chrome.storage.local.set({ sourceLanguage: sourceLanguageSelect.value });
});

refreshModelsBtn.addEventListener('click', async () => {
  await refreshModels(modelSelect.value, false);
});

saveBtn.addEventListener('click', async () => {
  await chrome.storage.local.set({
    apiKey: apiKeyInput.value.trim(),
    model: modelSelect.value,
    sourceLanguage: sourceLanguageSelect.value,
    includeSfx: includeSfxCheckbox.checked
  });
  if (apiKeyInput.value.trim()) {
    await refreshModels(modelSelect.value, true);
  }
  setStatus('Settings saved locally.', 'success');
});

translateBtn.addEventListener('click', async () => {
  if (!apiKeyInput.value.trim()) {
    setStatus('Add your Google AI Studio API key below first.', 'error');
    apiKeyInput.focus();
    return;
  }

  await chrome.storage.local.set({
    apiKey: apiKeyInput.value.trim(),
    model: modelSelect.value,
    sourceLanguage: sourceLanguageSelect.value,
    includeSfx: includeSfxCheckbox.checked
  });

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
