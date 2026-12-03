export const DEFAULT_MODEL = 'gemini-3.8-flash';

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

const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    bubbles: {
      type: 'ARRAY',
      description: 'All English manga speech bubbles, narration boxes, and captions visible in the image.',
      items: {
        type: 'OBJECT',
        properties: {
          box_2d: {
            type: 'ARRAY',
            items: { type: 'INTEGER' },
            description: 'Tight bounding box [ymin, xmin, ymax, xmax] normalized to 0-1000 around the English text inside the speech bubble or box.'
          },
          original: {
            type: 'STRING',
            description: 'The original English text found in this region.'
          },
          spanish: {
            type: 'STRING',
            description: 'Natural, idiomatic Spanish translation suitable for manga dialogue.'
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

function buildPrompt(includeSfx) {
  const sfxRule = includeSfx
    ? 'Include prominent English sound effects (kind: "sfx") as well as dialogue and narration boxes.'
    : 'Skip decorative background sound effects (SFX); only include speech bubbles, thought bubbles, and narration/caption boxes.';

  return [
    'You are an expert manga translator translating from English to natural, fluent Spanish.',
    'Analyze this screenshot of a manga page.',
    'Ignore browser UI, toolbars, scrollbars, watermarks, or website menus outside the manga artwork.',
    sfxRule,
    'For every English text region in the manga:',
    '1. Return a tight bounding box box_2d as [ymin, xmin, ymax, xmax] with integers from 0 to 1000.',
    '2. Keep each speech bubble as ONE combined entry (do not split lines of the same bubble into separate boxes).',
    '3. Translate into natural, concise Spanish that fits comfortably inside the bubble (keep punctuation like ¡! and ¿?).',
    'If there is no English manga text visible, return {"bubbles": []}.'
  ].join('\n');
}

export async function translateMangaImage({ apiKey, model = DEFAULT_MODEL, imageDataUrl, includeSfx = false }) {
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
            text: buildPrompt(includeSfx)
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

  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('Could not parse Gemini translation response.');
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
