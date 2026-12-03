(() => {
  if (window.__MANGA_ES_OVERLAY_INITIALIZED__) return;
  window.__MANGA_ES_OVERLAY_INITIALIZED__ = true;

  const HOST_ID = 'manga-es-overlay-host';
  let shadowRoot = null;
  let layerEl = null;
  let toolbarEl = null;
  let statusEl = null;
  let bubblesHidden = false;
  let captureState = null;
  let scrollRafPending = false;

  const STYLES = `
    :host {
      all: initial;
    }
    .overlay-layer {
      position: fixed;
      inset: 0;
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

    const toggleBtn = document.createElement('button');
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

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.textContent = 'Close';
    closeBtn.addEventListener('click', clearOverlay);

    toolbarEl.append(statusEl, toggleBtn, retryBtn, closeBtn);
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

  function snapshotCapturePosition() {
    const scrollEl = findScrollContainer();
    captureState = {
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      windowScrollX: window.scrollX,
      windowScrollY: window.scrollY,
      scrollEl,
      elScrollLeft: scrollEl ? scrollEl.scrollLeft : 0,
      elScrollTop: scrollEl ? scrollEl.scrollTop : 0
    };
  }

  function syncOverlayScroll() {
    if (!layerEl || !captureState) return;
    const dx =
      (window.scrollX - captureState.windowScrollX) +
      (captureState.scrollEl && captureState.scrollEl.isConnected
        ? captureState.scrollEl.scrollLeft - captureState.elScrollLeft
        : 0);
    const dy =
      (window.scrollY - captureState.windowScrollY) +
      (captureState.scrollEl && captureState.scrollEl.isConnected
        ? captureState.scrollEl.scrollTop - captureState.elScrollTop
        : 0);
    layerEl.style.transform = `translate3d(${-dx}px, ${-dy}px, 0)`;
  }

  function scheduleScrollSync() {
    if (!captureState || scrollRafPending) return;
    scrollRafPending = true;
    requestAnimationFrame(() => {
      scrollRafPending = false;
      syncOverlayScroll();
    });
  }

  function clearOverlay() {
    if (!shadowRoot) return;
    layerEl.innerHTML = '';
    layerEl.style.transform = '';
    layerEl.classList.remove('hidden');
    toolbarEl.classList.add('hidden');
    bubblesHidden = false;
    captureState = null;
  }

  function showStatus(text, isError = false) {
    ensureHost();
    toolbarEl.classList.remove('hidden');
    statusEl.textContent = text;
    statusEl.classList.toggle('error', isError);
  }

  async function renderBubbles(bubbles) {
    ensureHost();
    bubblesHidden = false;
    layerEl.classList.remove('hidden');
    layerEl.innerHTML = '';

    if (!bubbles || bubbles.length === 0) {
      showStatus('No manga text detected on screen.');
      return;
    }

    if (!captureState) {
      snapshotCapturePosition();
    }

    const { viewportWidth, viewportHeight } = captureState;
    const fragment = document.createDocumentFragment();
    const created = [];

    for (const bubble of bubbles) {
      const [ymin, xmin, ymax, xmax] = bubble.box_2d;
      const box = document.createElement('div');
      box.className = `bubble ${bubble.kind || 'dialogue'}`;
      box.style.top = `${(ymin / 1000) * viewportHeight}px`;
      box.style.left = `${(xmin / 1000) * viewportWidth}px`;
      box.style.height = `${Math.max(20, ((ymax - ymin) / 1000) * viewportHeight)}px`;
      box.style.width = `${Math.max(24, ((xmax - xmin) / 1000) * viewportWidth)}px`;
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

    showStatus(`${bubbles.length} ${bubbles.length === 1 ? 'bubble' : 'bubbles'} translated · Esc to clear`);
  }

  window.addEventListener('scroll', scheduleScrollSync, { capture: true, passive: true });

  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && toolbarEl && !toolbarEl.classList.contains('hidden')) {
      clearOverlay();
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
        await renderBubbles(message.bubbles);
        sendResponse({ ok: true });
        return;
      }

      if (message?.type === 'SHOW_ERROR') {
        showStatus(message.message || 'Translation failed.', true);
        sendResponse({ ok: true });
        return;
      }

      if (message?.type === 'CLEAR_OVERLAY') {
        clearOverlay();
        sendResponse({ ok: true });
        return;
      }

      sendResponse({ ok: false });
    })();

    return true;
  });
})();
