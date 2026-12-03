(() => {
  if (window.__MANGA_ES_OVERLAY_INITIALIZED__) return;
  window.__MANGA_ES_OVERLAY_INITIALIZED__ = true;

  const HOST_ID = 'manga-es-overlay-host';
  const CACHE_PREFIX = 'mangaCache:';
  const CACHE_INDEX_KEY = 'mangaCacheIndex';
  const MAX_CACHED_PAGES = 60;

  let shadowRoot = null;
  let layerEl = null;
  let toolbarEl = null;
  let statusEl = null;
  let toggleBtn = null;
  let bubblesHidden = false;
  let captureState = null;
  let activeScrollEl = null;
  let activeBubbles = [];
  let scrollRafPending = false;

  const STYLES = `
    :host {
      all: initial;
    }
    .overlay-layer {
      position: fixed;
      top: 0;
      left: 0;
      width: 0;
      height: 0;
      z-index: 2147483645;
      pointer-events: none;
      overflow: visible;
      will-change: transform;
      font-family: "Comic Sans MS", "Trebuchet MS", "Segoe UI", system-ui, sans-serif;
    }
    .overlay-layer.hidden {
      display: none;
    }
    .bubble {
      position: absolute;
      box-sizing: border-box;
      display: flex;
      align-items: center;
      justify-content: center;
      text-align: center;
      padding: 4px 6px;
      border-radius: 12px;
      background: rgba(255, 255, 255, 0.96);
      color: #141414;
      border: 1.5px solid rgba(20, 20, 20, 0.25);
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.14);
      line-height: 1.18;
      font-weight: 700;
      overflow: hidden;
      word-break: break-word;
      pointer-events: auto;
      cursor: help;
      transition: opacity 0.15s ease;
    }
    .bubble.narration {
      border-radius: 4px;
      background: rgba(252, 249, 238, 0.97);
      border: 1.5px solid #222;
      font-weight: 600;
    }
    .bubble.sfx {
      background: rgba(255, 244, 214, 0.94);
      border: 1.5px dashed #c83e2b;
      color: #a62614;
      font-style: italic;
      text-transform: uppercase;
    }
    .bubble:hover {
      opacity: 0.2;
    }
    .toolbar {
      position: fixed;
      right: 16px;
      bottom: 16px;
      z-index: 2147483647;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px;
      max-width: min(560px, calc(100vw - 32px));
      padding: 8px 12px;
      border-radius: 14px;
      background: rgba(20, 20, 24, 0.94);
      color: #f8f8f8;
      box-shadow: 0 6px 20px rgba(0, 0, 0, 0.35);
      font-family: "Segoe UI", system-ui, -apple-system, sans-serif;
      font-size: 12px;
      pointer-events: auto;
    }
    .toolbar.hidden {
      display: none;
    }
    .toolbar-status {
      padding: 2px 4px;
      color: #e5e7eb;
      line-height: 1.35;
      white-space: normal;
      word-break: break-word;
      user-select: text;
    }
    .toolbar-status.error {
      color: #fca5a5;
      flex: 1 1 100%;
    }
    .toolbar button {
      appearance: none;
      border: 1px solid rgba(255, 255, 255, 0.18);
      background: rgba(255, 255, 255, 0.1);
      color: #fff;
      border-radius: 999px;
      padding: 5px 10px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
    }
    .toolbar button:hover {
      background: rgba(255, 255, 255, 0.22);
    }
    .toolbar button.primary {
      background: #c83e2b;
      border-color: #c83e2b;
    }
    .toolbar button.primary:hover {
      background: #df4b37;
    }
  `;

  function getPageCacheKey() {
    return `${CACHE_PREFIX}${window.location.origin}${window.location.pathname}${window.location.search}`;
  }

  function ensureHost() {
    let host = document.getElementById(HOST_ID);
    if (host && shadowRoot) return;

    host = document.createElement('div');
    host.id = HOST_ID;
    document.documentElement.appendChild(host);

    shadowRoot = host.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = STYLES;
    shadowRoot.appendChild(style);

    layerEl = document.createElement('div');
    layerEl.className = 'overlay-layer';
    shadowRoot.appendChild(layerEl);

    toolbarEl = document.createElement('div');
    toolbarEl.className = 'toolbar hidden';

    statusEl = document.createElement('span');
    statusEl.className = 'toolbar-status';

    toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.textContent = 'Hide';
    toggleBtn.addEventListener('click', () => {
      bubblesHidden = !bubblesHidden;
      layerEl.classList.toggle('hidden', bubblesHidden);
      toggleBtn.textContent = bubblesHidden ? 'Show' : 'Hide';
    });

    const retryBtn = document.createElement('button');
    retryBtn.type = 'button';
    retryBtn.className = 'primary';
    retryBtn.textContent = 'Translate';
    retryBtn.addEventListener('click', async () => {
      await chrome.runtime.sendMessage({ type: 'TRANSLATE_IN_PAGE' });
    });

    const clearCacheBtn = document.createElement('button');
    clearCacheBtn.type = 'button';
    clearCacheBtn.textContent = 'Clear Cache';
    clearCacheBtn.addEventListener('click', async () => {
      await clearOverlayAndCache();
    });

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.textContent = 'Close';
    closeBtn.addEventListener('click', hideOverlay);

    toolbarEl.append(statusEl, toggleBtn, retryBtn, clearCacheBtn, closeBtn);
    shadowRoot.appendChild(toolbarEl);
  }

  function fitTextToBox(el) {
    let size = 18;
    const minSize = 9;
    el.style.fontSize = `${size}px`;
    while (size > minSize && (el.scrollHeight > el.clientHeight + 2 || el.scrollWidth > el.clientWidth + 2)) {
      size -= 1;
      el.style.fontSize = `${size}px`;
    }
  }

  function findScrollContainer() {
    const centerEl = document.elementFromPoint(
      Math.floor(window.innerWidth / 2),
      Math.floor(window.innerHeight / 2)
    );
    let el = centerEl;
    while (el && el !== document.body && el !== document.documentElement) {
      const style = window.getComputedStyle(el);
      const canScrollY =
        (style.overflowY === 'auto' || style.overflowY === 'scroll' || style.overflowY === 'overlay') &&
        el.scrollHeight > el.clientHeight + 2;
      const canScrollX =
        (style.overflowX === 'auto' || style.overflowX === 'scroll' || style.overflowX === 'overlay') &&
        el.scrollWidth > el.clientWidth + 2;
      if (canScrollY || canScrollX) {
        return el;
      }
      el = el.parentElement;
    }
    return null;
  }

  function getScrollOffsets() {
    if (!activeScrollEl || !activeScrollEl.isConnected) {
      activeScrollEl = findScrollContainer();
    }
    const scrollX = window.scrollX + (activeScrollEl ? activeScrollEl.scrollLeft : 0);
    const scrollY = window.scrollY + (activeScrollEl ? activeScrollEl.scrollTop : 0);
    return { scrollX, scrollY };
  }

  function snapshotCapturePosition() {
    activeScrollEl = findScrollContainer();
    const { scrollX, scrollY } = getScrollOffsets();
    captureState = {
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      scrollX,
      scrollY
    };
  }

  function syncOverlayScroll() {
    if (!layerEl || activeBubbles.length === 0) return;
    const { scrollX, scrollY } = getScrollOffsets();
    layerEl.style.transform = `translate3d(${-scrollX}px, ${-scrollY}px, 0)`;
  }

  function scheduleScrollSync() {
    if (activeBubbles.length === 0 || scrollRafPending) return;
    scrollRafPending = true;
    requestAnimationFrame(() => {
      scrollRafPending = false;
      syncOverlayScroll();
    });
  }

  function boxesOverlapSignificantly(a, b) {
    const xOverlap = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
    const yOverlap = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
    const intersection = xOverlap * yOverlap;
    if (intersection <= 0) return false;
    const minArea = Math.min(a.width * a.height, b.width * b.height);
    return minArea > 0 && intersection / minArea >= 0.45;
  }

  function mergeBubbles(existing, incoming) {
    const kept = existing.filter((oldBox) => !incoming.some((newBox) => boxesOverlapSignificantly(oldBox, newBox)));
    return [...kept, ...incoming];
  }

  async function readPageCache() {
    try {
      const key = getPageCacheKey();
      const stored = await chrome.storage.local.get(key);
      const entry = stored[key];
      if (entry && Array.isArray(entry.bubbles)) {
        return entry.bubbles;
      }
    } catch {
      // Storage unavailable or context invalidated
    }
    return [];
  }

  async function savePageCache(bubbles) {
    try {
      const key = getPageCacheKey();
      const now = Date.now();
      const { [CACHE_INDEX_KEY]: rawIndex = [] } = await chrome.storage.local.get(CACHE_INDEX_KEY);
      const index = Array.isArray(rawIndex) ? rawIndex.filter((item) => item?.key && item.key !== key) : [];
      index.push({ key, updatedAt: now });

      const keysToRemove = [];
      while (index.length > MAX_CACHED_PAGES) {
        const oldest = index.shift();
        if (oldest?.key) keysToRemove.push(oldest.key);
      }

      await chrome.storage.local.set({
        [key]: { bubbles, updatedAt: now },
        [CACHE_INDEX_KEY]: index
      });

      if (keysToRemove.length > 0) {
        await chrome.storage.local.remove(keysToRemove);
      }
    } catch (err) {
      console.warn('Could not save translation cache:', err);
    }
  }

  async function deletePageCache() {
    try {
      const key = getPageCacheKey();
      const { [CACHE_INDEX_KEY]: rawIndex = [] } = await chrome.storage.local.get(CACHE_INDEX_KEY);
      const index = Array.isArray(rawIndex) ? rawIndex.filter((item) => item?.key && item.key !== key) : [];
      await chrome.storage.local.remove(key);
      await chrome.storage.local.set({ [CACHE_INDEX_KEY]: index });
    } catch {
      // ignore
    }
  }

  function hideOverlay() {
    if (!shadowRoot) return;
    layerEl.classList.add('hidden');
    toolbarEl.classList.add('hidden');
    bubblesHidden = true;
    if (toggleBtn) toggleBtn.textContent = 'Show';
  }

  async function clearOverlayAndCache() {
    activeBubbles = [];
    captureState = null;
    await deletePageCache();
    if (!shadowRoot) return;
    layerEl.innerHTML = '';
    layerEl.style.transform = '';
    layerEl.classList.remove('hidden');
    toolbarEl.classList.add('hidden');
    bubblesHidden = false;
    if (toggleBtn) toggleBtn.textContent = 'Hide';
  }

  function showStatus(text, isError = false) {
    ensureHost();
    toolbarEl.classList.remove('hidden');
    statusEl.textContent = text;
    statusEl.classList.toggle('error', isError);
  }

  async function drawAbsoluteBubbles(bubbles, statusText) {
    ensureHost();
    activeBubbles = bubbles;
    bubblesHidden = false;
    if (toggleBtn) toggleBtn.textContent = 'Hide';
    layerEl.classList.remove('hidden');
    layerEl.innerHTML = '';

    if (!bubbles || bubbles.length === 0) {
      showStatus(statusText || 'No manga text detected on screen.');
      return;
    }

    const fragment = document.createDocumentFragment();
    const created = [];

    for (const bubble of bubbles) {
      const box = document.createElement('div');
      box.className = `bubble ${bubble.kind || 'dialogue'}`;
      box.style.top = `${bubble.y}px`;
      box.style.left = `${bubble.x}px`;
      box.style.height = `${bubble.height}px`;
      box.style.width = `${bubble.width}px`;
      box.textContent = bubble.spanish;
      if (bubble.original) {
        box.title = `Original: ${bubble.original} (hover fades overlay)`;
      }
      fragment.appendChild(box);
      created.push(box);
    }

    await new Promise((resolve) => {
      requestAnimationFrame(() => {
        layerEl.appendChild(fragment);
        syncOverlayScroll();
        for (const el of created) {
          fitTextToBox(el);
        }
        resolve();
      });
    });

    showStatus(statusText);
  }

  async function renderNewBubbles(rawBubbles) {
    if (!captureState) {
      snapshotCapturePosition();
    }

    const { viewportWidth, viewportHeight, scrollX, scrollY } = captureState;
    const incoming = (rawBubbles || []).map((bubble) => {
      const [ymin, xmin, ymax, xmax] = bubble.box_2d;
      return {
        x: Math.round((xmin / 1000) * viewportWidth + scrollX),
        y: Math.round((ymin / 1000) * viewportHeight + scrollY),
        width: Math.max(24, Math.round(((xmax - xmin) / 1000) * viewportWidth)),
        height: Math.max(20, Math.round(((ymax - ymin) / 1000) * viewportHeight)),
        spanish: bubble.spanish,
        original: bubble.original || '',
        kind: bubble.kind || 'dialogue'
      };
    });

    const existing = activeBubbles.length > 0 ? activeBubbles : await readPageCache();

    if (incoming.length === 0) {
      if (existing.length > 0) {
        await drawAbsoluteBubbles(existing, `No new text here · ${existing.length} saved on this page`);
      } else {
        await drawAbsoluteBubbles([], 'No manga text detected on screen.');
      }
      return;
    }

    const merged = mergeBubbles(existing, incoming);
    await savePageCache(merged);
    await drawAbsoluteBubbles(
      merged,
      `${incoming.length} translated (${merged.length} saved on page) · Esc to hide`
    );
  }

  async function restoreCachedTranslations() {
    const cached = await readPageCache();
    if (cached.length === 0) return;
    await drawAbsoluteBubbles(
      cached,
      `${cached.length} cached ${cached.length === 1 ? 'bubble' : 'bubbles'} restored · Esc to hide`
    );
  }

  window.addEventListener('scroll', scheduleScrollSync, { capture: true, passive: true });

  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && toolbarEl && !toolbarEl.classList.contains('hidden')) {
      hideOverlay();
    }
  });

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    (async () => {
      if (message?.type === 'PING') {
        sendResponse({ ok: true });
        return;
      }

      if (message?.type === 'PREPARE_CAPTURE') {
        ensureHost();
        layerEl.classList.add('hidden');
        toolbarEl.classList.add('hidden');
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        snapshotCapturePosition();
        sendResponse({ ok: true });
        return;
      }

      if (message?.type === 'SHOW_LOADING') {
        showStatus('Translating with Gemini...');
        sendResponse({ ok: true });
        return;
      }

      if (message?.type === 'RENDER_BUBBLES') {
        await renderNewBubbles(message.bubbles);
        sendResponse({ ok: true });
        return;
      }

      if (message?.type === 'SHOW_ERROR') {
        showStatus(message.message || 'Translation failed.', true);
        sendResponse({ ok: true });
        return;
      }

      if (message?.type === 'CLEAR_OVERLAY') {
        await clearOverlayAndCache();
        sendResponse({ ok: true });
        return;
      }

      sendResponse({ ok: false });
    })();

    return true;
  });

  restoreCachedTranslations();
})();
