export const DEFAULT_PROVIDER = 'gemini';
export const DEFAULT_MODEL = 'gemini-3.8-flash';
export const DEFAULT_LOCAL_URL = 'http://127.0.0.1:8080';
export const DEFAULT_LOCAL_MODEL = 'qwen4';
export const DEFAULT_SOURCE_LANGUAGE = 'auto';

const LANGUAGE_LABELS = {
  auto: 'the source language (English, Korean, Japanese, or Chinese)',
  en: 'English',
  ko: 'Korean (manhwa/webtoon Hangul)',
  ja: 'Japanese (manga, including vertical text and furigana)',
  zh: 'Chinese (manhua, Simplified or Traditional)'
};

const NON_VISION_MODEL_PATTERNS = [
  /tts/i,
  /audio/i,
  /live/i,
  /embedding/i,
  /\baqa\b/i,
  /transcribe/i,
  /image-generation/i,
  /-image(?:-|$)/i,
  /robotics/i,
  /computer-use/i,
  /^gemini-1\.0-pro/i,
  /^gemini-pro$/i
];

function isVisionCapableGeminiModel(m) {
  if (typeof m?.name !== 'string' || !m.name.startsWith('models/gemini')) return false;
  if (!Array.isArray(m.supportedGenerationMethods) || !m.supportedGenerationMethods.includes('generateContent')) {
    return false;
  }

  // If the API provides inputModalities metadata, require IMAGE input
  if (Array.isArray(m.inputModalities) && m.inputModalities.length > 0) {
    const hasImage = m.inputModalities.some((mod) => String(mod).toUpperCase() === 'IMAGE');
    if (!hasImage) return false;
  }

  const id = m.name.replace(/^models\//, '');
  if (NON_VISION_MODEL_PATTERNS.some((pattern) => pattern.test(id))) {
    return false;
  }

  return true;
}

export async function listAvailableModels(apiKey) {
  if (!apiKey || !apiKey.trim()) {
    throw new Error('Enter your API key first to load available models.');
  }

  const response = await fetch('https://generativelanguage.googleapis.com/v1beta/models', {
    headers: {
      'x-goog-api-key': apiKey.trim()
    }
  });

  if (!response.ok) {
    let message = `Failed to load models (${response.status})`;
    try {
      const errBody = await response.json();
      if (errBody?.error?.message) message = errBody.error.message;
    } catch {
      // keep default message
    }
    throw new Error(message);
  }

  const data = await response.json();
  const models = Array.isArray(data?.models) ? data.models : [];

  return models
    .filter(isVisionCapableGeminiModel)
    .map((m) => ({
      id: m.name.replace(/^models\//, ''),
      label: m.displayName ? `${m.displayName} (${m.name.replace(/^models\//, '')})` : m.name.replace(/^models\//, '')
    }))
    .sort((a, b) => {
      const aFlash = a.id.includes('flash') ? 0 : 1;
      const bFlash = b.id.includes('flash') ? 0 : 1;
      if (aFlash !== bFlash) return aFlash - bFlash;
      return b.id.localeCompare(a.id);
    });
}

export async function listLocalModels(localUrl = DEFAULT_LOCAL_URL) {
  const cleanUrl = (localUrl || DEFAULT_LOCAL_URL).trim().replace(/\/+$/, '');
  const response = await fetch(`${cleanUrl}/v1/models`, {
    signal: AbortSignal.timeout(5000)
  });

  if (!response.ok) {
    throw new Error(`Local server returned HTTP ${response.status}`);
  }

  const data = await response.json();
  const models = Array.isArray(data?.data) ? data.data : [];
  return models
    .filter((m) => typeof m?.id === 'string' && m.id.trim())
    .map((m) => ({ id: m.id.trim(), label: m.id.trim() }));
}

const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    bubbles: {
      type: 'ARRAY',
      description: 'All comic/manga/manhwa speech bubbles, narration boxes, and captions visible in the image.',
      items: {
        type: 'OBJECT',
        properties: {
          box_2d: {
            type: 'ARRAY',
            items: { type: 'INTEGER' },
            description: 'Tight bounding box [ymin, xmin, ymax, xmax] normalized to 0-1000 around the text inside the speech bubble or box.'
          },
          original: {
            type: 'STRING',
            description: 'The original text found in this region.'
          },
          spanish: {
            type: 'STRING',
            description: 'Natural, idiomatic Spanish translation suitable for comic/manga dialogue.'
          },
          kind: {
            type: 'STRING',
            enum: ['dialogue', 'narration', 'sfx'],
            description: 'Whether this region is spoken/thought dialogue, a narration box/caption, or a sound effect.'
          }
        },
        required: ['box_2d', 'spanish', 'kind']
      }
    }
  },
  required: ['bubbles']
};

function buildPrompt(includeSfx, sourceLanguage = DEFAULT_SOURCE_LANGUAGE) {
  const sourceDesc = LANGUAGE_LABELS[sourceLanguage] || LANGUAGE_LABELS.auto;
  const sfxRule = includeSfx
    ? 'Include prominent sound effects (kind: "sfx") as well as dialogue and narration boxes.'
    : 'Skip decorative background sound effects (SFX); only include speech bubbles, thought bubbles, and narration/caption boxes.';

  return [
    `You are an expert manga, manhwa, and manhua translator translating from ${sourceDesc} to natural, fluent Spanish.`,
    'Analyze this screenshot of a comic/manga page.',
    'Ignore browser UI, toolbars, scrollbars, watermarks, or website menus outside the artwork.',
    sfxRule,
    `For every text region in ${sourceDesc} inside the artwork:`,
    '1. Return a tight bounding box box_2d as [ymin, xmin, ymax, xmax] with integers from 0 to 1000.',
    '2. Keep each speech bubble as ONE combined entry (do not split lines or vertical columns of the same bubble into separate boxes).',
    '3. Translate into natural, concise Spanish that fits comfortably inside the bubble (keep punctuation like ¡! and ¿?).',
    'If there is no comic/manga text visible, return {"bubbles": []}.'
  ].join('\n');
}

const OPENAI_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    bubbles: {
      type: 'array',
      description: 'All comic/manga/manhwa speech bubbles, narration boxes, and captions visible in the image.',
      items: {
        type: 'object',
        properties: {
          box_2d: {
            type: 'array',
            items: { type: 'integer' },
            description: 'Tight bounding box [ymin, xmin, ymax, xmax] normalized to 0-1000 around the text inside the speech bubble or box.'
          },
          original: {
            type: 'string',
            description: 'The original text found in this region.'
          },
          spanish: {
            type: 'string',
            description: 'Natural, idiomatic Spanish translation suitable for comic/manga dialogue.'
          },
          kind: {
            type: 'string',
            enum: ['dialogue', 'narration', 'sfx']
          }
        },
        required: ['box_2d', 'spanish', 'kind'],
        additionalProperties: false
      }
    }
  },
  required: ['bubbles'],
  additionalProperties: false
};

function parseBubblesJson(rawText, providerLabel) {
  // Strip <think>...</think> reasoning blocks and optional markdown fences emitted by local models like Qwen4.
  const withoutThink = String(rawText || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const fenced = withoutThink.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : withoutThink;

  let parsed;
  try {
    parsed = JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start !== -1 && end > start) {
      try {
        parsed = JSON.parse(candidate.slice(start, end + 1));
      } catch {
        throw new Error(`Could not parse ${providerLabel} translation response.`);
      }
    } else {
      throw new Error(`Could not parse ${providerLabel} translation response.`);
    }
  }

  const bubbles = Array.isArray(parsed?.bubbles) ? parsed.bubbles : [];
  return bubbles
    .filter((b) => Array.isArray(b.box_2d) && b.box_2d.length === 4 && typeof b.spanish === 'string' && b.spanish.trim())
    .map((b) => {
      const [ymin, xmin, ymax, xmax] = b.box_2d.map((n) => Math.max(0, Math.min(1000, Number(n) || 0)));
      return {
        box_2d: [ymin, xmin, ymax, xmax],
        original: typeof b.original === 'string' ? b.original.trim() : '',
        spanish: b.spanish.trim(),
        kind: b.kind || 'dialogue'
      };
    })
    .filter((b) => b.box_2d[2] > b.box_2d[0] && b.box_2d[3] > b.box_2d[1]);
}

async function translateMangaImageLocal({
  localUrl = DEFAULT_LOCAL_URL,
  model = DEFAULT_LOCAL_MODEL,
  imageDataUrl,
  includeSfx = false,
  sourceLanguage = DEFAULT_SOURCE_LANGUAGE
}) {
  const cleanUrl = (localUrl || DEFAULT_LOCAL_URL).trim().replace(/\/+$/, '');
  const endpoint = `${cleanUrl}/v1/chat/completions`;

  let response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Session-ID': 'manga-es-overlay'
      },
      body: JSON.stringify({
        model: (model || DEFAULT_LOCAL_MODEL).trim(),
        temperature: 0.2,
        response_format: {
          type: 'json_schema',
          json_schema: {
            name: 'manga_translation',
            strict: true,
            schema: OPENAI_RESPONSE_SCHEMA
          }
        },
        messages: [
          {
            role: 'user',
            content: [
              { type: 'image_url', image_url: { url: imageDataUrl } },
              { type: 'text', text: buildPrompt(includeSfx, sourceLanguage) }
            ]
          }
        ]
      }),
      signal: AbortSignal.timeout(120000)
    });
  } catch (err) {
    if (err?.name === 'TimeoutError') {
      throw new Error('Local model timed out after 120s. Qwen4 may still be loading or busy.');
    }
    throw new Error(`Could not reach local server at ${cleanUrl}. Make sure llama-swap is running.`);
  }

  if (!response.ok) {
    let message = `Local server error (${response.status})`;
    try {
      const errBody = await response.json();
      if (errBody?.error?.message) message = errBody.error.message;
    } catch {
      // keep default message
    }
    throw new Error(message);
  }

  const data = await response.json();
  const rawText = data?.choices?.[0]?.message?.content;
  if (!rawText) {
    throw new Error('Local model returned an empty response.');
  }

  return parseBubblesJson(rawText, 'local model');
}

export async function translateMangaImage({
  provider = DEFAULT_PROVIDER,
  apiKey,
  localUrl = DEFAULT_LOCAL_URL,
  model = DEFAULT_MODEL,
  imageDataUrl,
  includeSfx = false,
  sourceLanguage = DEFAULT_SOURCE_LANGUAGE
}) {
  if (provider === 'local') {
    return await translateMangaImageLocal({
      localUrl,
      model: model || DEFAULT_LOCAL_MODEL,
      imageDataUrl,
      includeSfx,
      sourceLanguage
    });
  }

  if (!apiKey || !apiKey.trim()) {
    throw new Error('Missing Gemini API key. Open the extension popup to add your Google AI Studio API key.');
  }

  const base64Data = imageDataUrl.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');
  const mimeMatch = imageDataUrl.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,/);
  const mimeType = mimeMatch ? mimeMatch[1] : 'image/jpeg';

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model.trim() || DEFAULT_MODEL)}:generateContent`;
  const requestBody = JSON.stringify({
    contents: [
      {
        parts: [
          {
            inline_data: {
              mime_type: mimeType,
              data: base64Data
            }
          },
          {
            text: buildPrompt(includeSfx, sourceLanguage)
          }
        ]
      }
    ],
    generationConfig: {
      temperature: 0.2,
      responseMimeType: 'application/json',
      responseSchema: RESPONSE_SCHEMA
    }
  });

  let response;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey.trim()
        },
        body: requestBody,
        signal: AbortSignal.timeout(35000)
      });
    } catch (err) {
      if (err?.name === 'TimeoutError') {
        throw new Error('Request timed out after 35s. Try switching to a faster Flash-Lite model.');
      }
      throw err;
    }

    if (response.status !== 503 || attempt === 1) break;
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }

  if (!response.ok) {
    let message = `Gemini API error (${response.status})`;
    try {
      const errBody = await response.json();
      if (errBody?.error?.message) {
        message = errBody.error.message;
      }
    } catch {
      // keep default status message
    }
    throw new Error(message);
  }

  const data = await response.json();
  const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!rawText) {
    throw new Error('Gemini returned an empty response. Try again on a clearer manga page.');
  }

  return parseBubblesJson(rawText, 'Gemini');
}
