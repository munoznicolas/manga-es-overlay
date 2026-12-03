const apiKeyInput = document.getElementById('api-key');
const modelSelect = document.getElementById('model');
const includeSfxCheckbox = document.getElementById('include-sfx');
const saveBtn = document.getElementById('save-btn');
const translateBtn = document.getElementById('translate-btn');
const sidepanelBtn = document.getElementById('sidepanel-btn');
const clearBtn = document.getElementById('clear-btn');
const statusEl = document.getElementById('status');

function setStatus(text, tone = '') {
  statusEl.textContent = text;
  statusEl.className = `status ${tone}`.trim();
}

async function loadSettings() {
  const { apiKey = '', model = 'gemini-2.5-flash', includeSfx = false } =
    await chrome.storage.local.get(['apiKey', 'model', 'includeSfx']);

  apiKeyInput.value = apiKey;
  modelSelect.value = model;
  includeSfxCheckbox.checked = Boolean(includeSfx);
}

saveBtn.addEventListener('click', async () => {
  await chrome.storage.local.set({
    apiKey: apiKeyInput.value.trim(),
    model: modelSelect.value,
    includeSfx: includeSfxCheckbox.checked
  });
  setStatus('Settings saved locally.', 'success');
});

translateBtn.addEventListener('click', async () => {
  if (!apiKeyInput.value.trim()) {
    setStatus('Add your Google AI Studio API key below first.', 'error');
    apiKeyInput.focus();
    return;
  }

  // Ensure any unsaved edits are persisted before translating
  await chrome.storage.local.set({
    apiKey: apiKeyInput.value.trim(),
    model: modelSelect.value,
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
    setStatus('Overlay cleared.');
  } catch (err) {
    setStatus(err.message || 'Could not clear overlay.', 'error');
  }
});

loadSettings();
