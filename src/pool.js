import { buildPrompt, normalizeBubbles, DEFAULT_SOURCE_LANGUAGE } from './gemini.js';

export const DEFAULT_POOL_URL = 'http://127.0.0.1:8080';
export const DEFAULT_POOL_MODEL = 'qwen4';
export const POOL_SESSION_ID = 'manga-es-overlay';

const POOL_RESPONSE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    bubbles: {
      type: 'array',
      description: 'All comic/manga/manhwa speech bubbles, narration boxes, and captions visible in the image.',
      items: {
        type: 'object',
        additionalProperties: false,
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
            enum: ['dialogue', 'narration', 'sfx'],
            description: 'Whether this region is spoken/thought dialogue, a narration box/caption, or a sound effect.'
          }
        },
        required: ['box_2d', 'original', 'spanish', 'kind']
      }
    }
  },
  required: ['bubbles']
};

export function normalizePoolUrl(rawUrl) {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) {
    throw new Error('Enter a valid URL starting with http:// (e.g. http://192.168.1.x:8080).');
  }

  const stripped = trimmed
    .replace(/\/+$/, '')
    .replace(/\/v1\/chat\/completions$/i, '')
    .replace(/\/v1\/models$/i, '')
    .replace(/\/v1$/i, '')
    .replace(/\/+$/, '');

  let parsed;
  try {
    parsed = new URL(stripped);
  } catch {
    throw new Error('Enter a valid URL starting with http:// (e.g. http://192.168.1.x:8080).');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Enter a valid URL starting with http:// (e.g. http://192.168.1.x:8080).');
  }

  return stripped;
}

export function extractJsonObject(rawContent) {
  const cleaned = String(rawContent || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/```(?:json)?\s*/gi, '')
    .replace(/```/g, '')
    .trim();

  if (!cleaned) {
    throw new Error('Local Pool returned an empty response. Try again on a clearer manga page.');
  }

  try {
    return JSON.parse(cleaned);
  } catch {
    throw new Error('Could not parse Local Pool translation response.');
  }
}

function formatPoolNetworkError(err, baseUrl, fallbackMessage) {
  if (err?.name === 'TimeoutError') {
    return new Error(fallbackMessage);
  }
  if (err instanceof TypeError) {
    return new Error(`Cannot reach pool server at ${baseUrl}. Check the URL and that pool-proxy is running.`);
  }
  return err;
}

export async function listPoolModels(poolUrl) {
  const baseUrl = normalizePoolUrl(poolUrl);
  let response;
  try {
    response = await fetch(`${baseUrl}/v1/models`, {
      signal: AbortSignal.timeout(5000)
    });
  } catch (err) {
    throw formatPoolNetworkError(
      err,
      baseUrl,
      `Timed out reaching ${baseUrl}. Check the URL and that pool-proxy is running.`
    );
  }

  if (!response.ok) {
    let message = `Failed to load pool models (${response.status})`;
    try {
      const errBody = await response.json();
      if (errBody?.error?.message) message = errBody.error.message;
    } catch {
      // keep default message
    }
    throw new Error(message);
  }

  const data = await response.json();
  const models = Array.isArray(data?.data) ? data.data : [];
  return models
    .filter((m) => typeof m?.id === 'string' && m.id.trim())
    .map((m) => ({
      id: m.id.trim(),
      label: m.id.trim()
    }));
}

export async function translateMangaImagePool({
  poolUrl,
  model = DEFAULT_POOL_MODEL,
  imageDataUrl,
  includeSfx = false,
  sourceLanguage = DEFAULT_SOURCE_LANGUAGE
}) {
  const baseUrl = normalizePoolUrl(poolUrl);
  const chosenModel = String(model || '').trim() || DEFAULT_POOL_MODEL;

  const requestBody = JSON.stringify({
    model: chosenModel,
    temperature: 0.2,
    chat_template_kwargs: { enable_thinking: false },
    response_format: {
      type: 'json_schema',
      json_schema: {
        name: 'manga_translation',
        strict: true,
        schema: POOL_RESPONSE_SCHEMA
      }
    },
    messages: [
      {
        role: 'user',
        content: [
          {
            type: 'image_url',
            image_url: { url: imageDataUrl }
          },
          {
            type: 'text',
            text: buildPrompt(includeSfx, sourceLanguage)
          }
        ]
      }
    ]
  });

  let response;
  try {
    response = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Session-ID': POOL_SESSION_ID
      },
      body: requestBody,
      signal: AbortSignal.timeout(120000)
    });
  } catch (err) {
    throw formatPoolNetworkError(
      err,
      baseUrl,
      'Local Pool request timed out after 120s. The worker may be cold-starting or busy.'
    );
  }

  if (!response.ok) {
    if (response.status === 503) {
      throw new Error('Local Pool has no available workers (503). Check /pool/status or resume a worker.');
    }
    let message = `Local Pool error (${response.status})`;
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
  const rawContent = data?.choices?.[0]?.message?.content;
  const parsed = extractJsonObject(rawContent);
  return normalizeBubbles(parsed);
}
