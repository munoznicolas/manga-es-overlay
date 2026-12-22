# Privacy Policy for Manga ES Overlay

**Last updated:** December 22, 2026

Manga ES Overlay is a personal Chrome extension that translates manga, manhwa, and manhua pages into Spanish using Google Gemini vision models.

## 1. Data Collected and Processed

Manga ES Overlay does **not** collect, store, sell, or share any personal data on developer-owned servers. There are no analytics, tracking scripts, or third-party advertising SDKs.

When you use the extension, the following data is processed locally in your browser or sent directly to Google's Gemini API:

- **User Settings (`chrome.storage.local`):** Your Google AI Studio API key, preferred Gemini model, source language selection, and sound-effect (SFX) translation preference are stored locally in your browser's extension storage and never leave your device except when authenticating requests to Google's Gemini API.
- **Visible Tab Screenshot (User-Triggered Only):** When you explicitly trigger a translation (via the popup button, Side Panel button, or the `Alt+T` keyboard shortcut), the extension captures a screenshot of the currently visible browser tab. This image is downscaled locally and sent directly from your browser to Google's Gemini API (`https://generativelanguage.googleapis.com`) using your own API key.
- **Temporary Session State (`chrome.storage.session`):** A temporary in-memory lock timestamp is used while a translation request is active and cleared immediately afterward.

## 2. Third-Party Services

Translation requests are sent directly to the **Google Gemini API** (`generativelanguage.googleapis.com`) under your own Google AI Studio API key. Please refer to [Google's Privacy Policy](https://policies.google.com/privacy) and [Google AI Studio / Gemini API Terms](https://ai.google.dev/gemini-api/terms) for details on how Google handles API requests.

## 3. Data Retention

The developer does not operate any backend server and retains zero copies of your screenshots, translated text, browsing history, or API keys.

## 4. Contact

If you have questions about this privacy policy, please open an issue on the [GitHub repository](https://github.com/munoznicolas/manga-es-overlay/issues).
