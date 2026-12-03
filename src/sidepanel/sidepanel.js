const translateBtn = document.getElementById('translate-btn');
const toggleBtn = document.getElementById('toggle-btn');
const statusEl = document.getElementById('status');
const stageWrap = document.getElementById('stage-wrap');
const stageEl = document.getElementById('stage');
const pageImg = document.getElementById('page-img');
const bubbleLayer = document.getElementById('bubble-layer');
const transcriptWrap = document.getElementById('transcript-wrap');
const transcriptList = document.getElementById('transcript-list');

let overlayHidden = false;

function setStatus(text, tone = '') {
  statusEl.textContent = text;
  statusEl.className = `status ${tone}`.trim();
}

function fitTextToBox(el) {
  let size = 15;
  const minSize = 8;
  el.style.fontSize = `${size}px`;
  while (size > minSize && (el.scrollHeight > el.clientHeight + 2 || el.scrollWidth > el.clientWidth + 2)) {
    size -= 1;
    el.style.fontSize = `${size}px`;
  }
}

function refitAllBubbles() {
  const boxes = bubbleLayer.querySelectorAll('.bubble');
  for (const box of boxes) {
    fitTextToBox(box);
  }
}

const resizeObserver = new ResizeObserver(() => {
  requestAnimationFrame(refitAllBubbles);
});
resizeObserver.observe(stageEl);

function renderResult({ imageDataUrl, bubbles }) {
  overlayHidden = false;
  bubbleLayer.classList.remove('hidden');
  toggleBtn.textContent = 'Hide Overlay';
  toggleBtn.disabled = false;

  pageImg.src = imageDataUrl;
  stageWrap.classList.remove('hidden');

  bubbleLayer.innerHTML = '';
  transcriptList.innerHTML = '';

  const bubbleFragment = document.createDocumentFragment();
  const listFragment = document.createDocumentFragment();

  for (const bubble of bubbles) {
    const [ymin, xmin, ymax, xmax] = bubble.box_2d;
    const box = document.createElement('div');
    box.className = `bubble ${bubble.kind || 'dialogue'}`;
    box.style.top = `${ymin / 10}%`;
    box.style.left = `${xmin / 10}%`;
    box.style.height = `${Math.max(2, (ymax - ymin) / 10)}%`;
    box.style.width = `${Math.max(2, (xmax - xmin) / 10)}%`;
    box.textContent = bubble.spanish;
    if (bubble.original) {
      box.title = `Original: ${bubble.original}`;
    }
    bubbleFragment.appendChild(box);

    const item = document.createElement('li');
    const esDiv = document.createElement('div');
    esDiv.className = 'transcript-es';
    esDiv.textContent = bubble.spanish;
    item.appendChild(esDiv);

    if (bubble.original) {
      const enDiv = document.createElement('div');
      enDiv.className = 'transcript-en';
      enDiv.textContent = bubble.original;
      item.appendChild(enDiv);
    }
    listFragment.appendChild(item);
  }

  bubbleLayer.appendChild(bubbleFragment);
  transcriptList.appendChild(listFragment);
  transcriptWrap.classList.toggle('hidden', bubbles.length === 0);

  pageImg.onload = () => {
    requestAnimationFrame(refitAllBubbles);
  };
}

translateBtn.addEventListener('click', async () => {
  translateBtn.disabled = true;
  setStatus('Capturing tab and translating with Gemini...');

  try {
    const response = await chrome.runtime.sendMessage({ type: 'TRANSLATE_FOR_SIDEPANEL' });
    if (!response?.ok) {
      setStatus(response?.error || 'Translation failed.', 'error');
      return;
    }

    renderResult(response);
    setStatus(
      response.bubbles.length > 0
        ? `Translated ${response.bubbles.length} regions. Hover any bubble to peek at the English.`
        : 'No English manga text detected on screen.',
      'success'
    );
  } catch (err) {
    setStatus(err.message || 'Could not reach background worker.', 'error');
  } finally {
    translateBtn.disabled = false;
  }
});

toggleBtn.addEventListener('click', () => {
  overlayHidden = !overlayHidden;
  bubbleLayer.classList.toggle('hidden', overlayHidden);
  toggleBtn.textContent = overlayHidden ? 'Show Overlay' : 'Hide Overlay';
});
