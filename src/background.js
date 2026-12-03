import { translateMangaImage, DEFAULT_MODEL } from './gemini.js';

const DEFAULT_SETTINGS = {
  apiKey: '',
  model: DEFAULT_MODEL,
  includeSfx: false
};

const RETIRED_MODELS = new Set(['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.5-pro']);

async function getSettings() {
  const stored = await chrome.storage.local.get(Object.keys(DEFAULT_SETTINGS));
  const settings = { ...DEFAULT_SETTINGS, ...stored };
  if (RETIRED_MODELS.has(settings.model)) {
    settings.model = DEFAULT_MODEL;
    await chrome.storage.local.set({ model: DEFAULT_MODEL });
  }
  return settings;
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab || !tab.id) {
    throw new Error('No active browser tab found.');
  }
  return tab;
}

function isLikelyRestrictedOrPdfUrl(url = '') {
  if (!url) return true;
  if (
    url.startsWith('chrome://') ||
    url.startsWith('chrome-extension://') ||
    url.startsWith('edge://') ||
    url.startsWith('about:') ||
    url.startsWith('https://chromewebstore.google.com')
  ) {
    return true;
  }
  const cleanUrl = url.split(/[?#]/)[0].toLowerCase();
  return cleanUrl.endsWith('.pdf');
}

async function ensureContentScript(tabId) {
  try {
    await chrome.tabs.sendMessage(tabId, { type: 'PING' });
    return true;
  } catch {
    // Not yet injected; try injecting now
  }

  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['src/content.js']
    });
    return true;
  } catch {
    return false;
  }
}

async function captureTabImage(windowId) {
  return await chrome.tabs.captureVisibleTab(windowId, {
    format: 'jpeg',
    quality: 85
  });
}

async function setBusy(busy) {
  await chrome.storage.session.set({ isTranslating: busy });
  await chrome.action.setBadgeText({ text: busy ? '...' : '' });
  if (busy) {
    await chrome.action.setBadgeBackgroundColor({ color: '#c83e2b' });
  }
}

async function handleTranslateInPage(tab) {
  const { isTranslating = false } = await chrome.storage.session.get('isTranslating');
  if (isTranslating) {
    return { ok: false, error: 'A translation is already in progress.' };
  }

  const settings = await getSettings();
  if (!settings.apiKey.trim()) {
    return {
      ok: false,
      needsApiKey: true,
      error: 'Please enter your Google AI Studio API key in the popup first.'
    };
  }

  const canInject = !isLikelyRestrictedOrPdfUrl(tab.url) && (await ensureContentScript(tab.id));
  if (!canInject) {
    return {
      ok: false,
      fallbackToSidePanel: true,
      error: 'Chrome blocks direct overlays on PDF viewer or browser pages. Use the Side Panel button instead!'
    };
  }

  await setBusy(true);
  try {
    // Hide any existing overlay briefly so we capture the clean English manga page
    await chrome.tabs.sendMessage(tab.id, { type: 'PREPARE_CAPTURE' });
    const imageDataUrl = await captureTabImage(tab.windowId);
    await chrome.tabs.sendMessage(tab.id, { type: 'SHOW_LOADING' });

    const bubbles = await translateMangaImage({
      apiKey: settings.apiKey,
      model: settings.model,
      imageDataUrl,
      includeSfx: settings.includeSfx
    });

    await chrome.tabs.sendMessage(tab.id, {
      type: 'RENDER_BUBBLES',
      bubbles
    });

    return { ok: true, count: bubbles.length };
  } catch (err) {
    try {
      await chrome.tabs.sendMessage(tab.id, {
        type: 'SHOW_ERROR',
        message: err.message || 'Translation failed.'
      });
    } catch {
      // Tab may have navigated away
    }
    return { ok: false, error: err.message || 'Translation failed.' };
  } finally {
    await setBusy(false);
  }
}

async function handleTranslateForSidePanel() {
  const { isTranslating = false } = await chrome.storage.session.get('isTranslating');
  if (isTranslating) {
    return { ok: false, error: 'A translation is already in progress.' };
  }

  const settings = await getSettings();
  if (!settings.apiKey.trim()) {
    return {
      ok: false,
      needsApiKey: true,
      error: 'Please add your Google AI Studio API key in the extension popup first.'
    };
  }

  const tab = await getActiveTab();
  await setBusy(true);
  try {
    const imageDataUrl = await captureTabImage(tab.windowId);
    const bubbles = await translateMangaImage({
      apiKey: settings.apiKey,
      model: settings.model,
      imageDataUrl,
      includeSfx: settings.includeSfx
    });

    return {
      ok: true,
      imageDataUrl,
      bubbles,
      tabTitle: tab.title || 'Manga Page'
    };
  } catch (err) {
    return { ok: false, error: err.message || 'Could not capture or translate this tab.' };
  } finally {
    await setBusy(false);
  }
}

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== 'translate-page') return;
  try {
    const tab = await getActiveTab();
    const result = await handleTranslateInPage(tab);
    if (!result.ok && result.fallbackToSidePanel) {
      await chrome.sidePanel.open({ windowId: tab.windowId });
    }
  } catch (err) {
    console.error('Manga ES Overlay shortcut error:', err);
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  (async () => {
    try {
      if (message?.type === 'TRANSLATE_IN_PAGE') {
        const tab = sender.tab || (await getActiveTab());
        sendResponse(await handleTranslateInPage(tab));
        return;
      }

      if (message?.type === 'TRANSLATE_FOR_SIDEPANEL') {
        sendResponse(await handleTranslateForSidePanel());
        return;
      }

      if (message?.type === 'CLEAR_OVERLAY') {
        const tab = await getActiveTab();
        try {
          await chrome.tabs.sendMessage(tab.id, { type: 'CLEAR_OVERLAY' });
        } catch {
          // Overlay not present on this tab
        }
        sendResponse({ ok: true });
        return;
      }

      sendResponse({ ok: false, error: 'Unknown message type.' });
    } catch (err) {
      sendResponse({ ok: false, error: err.message || 'Unexpected error.' });
    }
  })();

  return true;
});
