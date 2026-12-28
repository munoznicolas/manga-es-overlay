import { translateMangaImage, DEFAULT_MODEL, DEFAULT_SOURCE_LANGUAGE } from './gemini.js';
import {
  translateMangaImagePool,
  normalizePoolUrl,
  DEFAULT_POOL_URL,
  DEFAULT_POOL_MODEL
} from './pool.js';

const DEFAULT_SETTINGS = {
  provider: 'gemini',
  apiKey: '',
  model: DEFAULT_MODEL,
  poolUrl: DEFAULT_POOL_URL,
  poolModel: DEFAULT_POOL_MODEL,
  sourceLanguage: DEFAULT_SOURCE_LANGUAGE,
  includeSfx: false
};

function validateProviderSettings(settings) {
  if (settings.provider === 'pool') {
    try {
      normalizePoolUrl(settings.poolUrl);
    } catch (err) {
      return {
        ok: false,
        error: err.message
      };
    }
    return { ok: true };
  }

  if (!settings.apiKey.trim()) {
    return {
      ok: false,
      needsApiKey: true,
      error: 'Please enter your Google AI Studio API key in the popup first.'
    };
  }
  return { ok: true };
}

async function runTranslation(settings, imageDataUrl) {
  if (settings.provider === 'pool') {
    return await translateMangaImagePool({
      poolUrl: settings.poolUrl,
      model: settings.poolModel,
      imageDataUrl,
      includeSfx: settings.includeSfx,
      sourceLanguage: settings.sourceLanguage
    });
  }

  return await translateMangaImage({
    apiKey: settings.apiKey,
    model: settings.model,
    imageDataUrl,
    includeSfx: settings.includeSfx,
    sourceLanguage: settings.sourceLanguage
  });
}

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

const MAX_IMAGE_DIMENSION = 1280;
const JPEG_QUALITY = 0.78;

async function blobToDataUrl(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return `data:${blob.type || 'image/jpeg'};base64,${btoa(binary)}`;
}

async function downscaleImageDataUrl(dataUrl, maxDimension = MAX_IMAGE_DIMENSION, quality = JPEG_QUALITY) {
  try {
    const res = await fetch(dataUrl);
    const blob = await res.blob();
    const bitmap = await createImageBitmap(blob);

    const { width, height } = bitmap;
    const longest = Math.max(width, height);
    if (longest <= maxDimension) {
      bitmap.close();
      return dataUrl;
    }

    const scale = maxDimension / longest;
    const targetW = Math.max(1, Math.round(width * scale));
    const targetH = Math.max(1, Math.round(height * scale));

    const canvas = new OffscreenCanvas(targetW, targetH);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap, 0, 0, targetW, targetH);
    bitmap.close();

    const resizedBlob = await canvas.convertToBlob({ type: 'image/jpeg', quality });
    return await blobToDataUrl(resizedBlob);
  } catch (err) {
    console.warn('Image downscale failed, using original capture:', err);
    return dataUrl;
  }
}

async function captureTabImage(windowId) {
  return await chrome.tabs.captureVisibleTab(windowId, {
    format: 'jpeg',
    quality: 85
  });
}

const LOCK_TTL_MS = 130000;

async function isTranslationLocked() {
  const { translatingSince = 0 } = await chrome.storage.session.get('translatingSince');
  if (!translatingSince) return false;
  if (Date.now() - translatingSince > LOCK_TTL_MS) {
    await setBusy(false);
    return false;
  }
  return true;
}

async function setBusy(busy) {
  await chrome.storage.session.set({ translatingSince: busy ? Date.now() : 0 });
  await chrome.action.setBadgeText({ text: busy ? '...' : '' });
  if (busy) {
    await chrome.action.setBadgeBackgroundColor({ color: '#c83e2b' });
  }
}

async function handleTranslateInPage(tab) {
  if (await isTranslationLocked()) {
    return { ok: false, error: 'A translation is already in progress. Click Clear to cancel/reset.' };
  }

  const settings = await getSettings();
  const validation = validateProviderSettings(settings);
  if (!validation.ok) {
    return validation;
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
    const rawImageDataUrl = await captureTabImage(tab.windowId);
    await chrome.tabs.sendMessage(tab.id, { type: 'SHOW_LOADING' });

    const apiImageDataUrl = await downscaleImageDataUrl(rawImageDataUrl);
    const bubbles = await runTranslation(settings, apiImageDataUrl);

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
  if (await isTranslationLocked()) {
    return { ok: false, error: 'A translation is already in progress. Click Clear in the popup to reset.' };
  }

  const settings = await getSettings();
  const validation = validateProviderSettings(settings);
  if (!validation.ok) {
    return validation;
  }

  const tab = await getActiveTab();
  await setBusy(true);
  try {
    const imageDataUrl = await captureTabImage(tab.windowId);
    const apiImageDataUrl = await downscaleImageDataUrl(imageDataUrl);
    const bubbles = await runTranslation(settings, apiImageDataUrl);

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
        await setBusy(false);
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
