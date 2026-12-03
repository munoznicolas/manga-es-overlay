# Manga ES Overlay

A personal Chrome extension (Manifest V3) that translates English, Korean, Japanese, and Chinese manga/manhwa/manhua pages into Spanish using Google Gemini vision models.

## Features

- **Multi-language source selector:** Supports Auto-detect, English, Korean (한국어), Japanese (日本語), and Chinese (中文) → Spanish.

- **In-Page Overlay Mode:** Translates speech bubbles and narration boxes directly on top of web-based manga readers (`Alt + T` or click **Translate Page (Overlay)**).
- **Side Panel Mode (PDF-friendly):** Works with Chrome's built-in PDF viewer (and local `.pdf` files) by capturing the current tab and rendering the Spanish overlay + full text list in Chrome's Side Panel.
- **Hover to peek:** Hovering over any translated bubble fades it so you can see the original English text underneath.
- **100% local:** Your Google AI Studio API key is stored only in your browser (`chrome.storage.local`) and sent directly to Google's Gemini API.

## Setup (5 minutes)

### 1. Get a Google AI Studio API key
1. Go to [Google AI Studio](https://aistudio.google.com/apikey).
2. Sign in with a Google account and click **Create API key**.
3. Copy the key (starts with `AIza...`).

### 2. Load the extension in Google Chrome
1. Open Chrome and go to `chrome://extensions`.
2. Turn on **Developer mode** (top-right toggle).
3. Click **Load unpacked** and select this repository folder (`manga-es-overlay`).
4. *(Optional, for local `.pdf` files)* Click **Details** on **Manga ES Overlay** and turn on **Allow access to file URLs**.

### 3. Configure your API key
1. Click the **Manga ES Overlay** icon in Chrome's toolbar (pin it for quick access).
2. Paste your Google AI Studio API key under **Google Gemini Settings**.
3. Click **Save Settings**.

## How to Use

- **On a web-based manga reader:** Press `Alt + T` (or click **Translate Page (Overlay)** in the popup). Press `Esc` or click **Close** to clear the overlay before turning the page.
- **On a PDF in Chrome's built-in viewer:** Click **Open Side Panel (PDF)** in the popup, then click **Translate Current Tab** whenever you turn to a new page.
