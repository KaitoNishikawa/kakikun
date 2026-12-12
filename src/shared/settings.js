/* Shared settings: loaded by the service worker (importScripts), the options page and the content scripts. */
/* global chrome */

/** Default settings. Any note type with the sentence and audio fields works; there is no note-type setting. */
const MANAPUA_DEFAULTS = {
  enabled: true, // the toolbar popup's On/Off switch: off hides everything Manapua adds to the page
  ankiUrl: 'http://127.0.0.1:8765',
  ankiApiKey: '',
  // Blank on install: the user must fill these in (see MANAPUA_REQUIRED); mining stops with an error until then.
  watchDeck: '',
  sentenceField: '',
  audioField: '',
  padBefore: 0.25,
  padAfter: 0.25,
  mp3Bitrate: 128,
  netflixCapture: 'auto', // 'auto' = system audio only when Netflix plays via Media Foundation; 'tab' | 'system' to force
  subtitleLanguage: 'ja',
  preferClosedCaptions: false,
  overlayEnabled: true, // last 字 choice: the starting state for new tabs (each tab then keeps its own)
  overlayBackground: true, // dark box behind Manapua's subtitles
  overlayBackgroundOpacity: 60, // percent
  overlayScale: 1,
  // YouTube Shorts' own subtitle look: the video is narrow, so no background box by default.
  shortsOverlayBackground: false,
  shortsOverlayBackgroundOpacity: 60, // percent
  shortsOverlayScale: 1,
};

/** Settings that have no default and must be set before mining, with their names as the options page shows them. */
const MANAPUA_REQUIRED = {
  watchDeck: 'Deck to watch for new cards',
  sentenceField: 'Sentence field',
  audioField: 'Audio field',
};

/** Error message naming the required settings that are still blank, or '' when all are set. */
function manapuaSetupError(settings) {
  const missing = Object.keys(MANAPUA_REQUIRED)
    .filter((key) => !String(settings[key] || '').trim())
    .map((key) => `"${MANAPUA_REQUIRED[key]}"`);
  if (!missing.length) return '';
  const last = missing.pop();
  // "A", "A and B", "A, B, and C"
  const list = !missing.length ? last : `${missing.join(', ')}${missing.length > 1 ? ',' : ''} and ${last}`;
  return `Manapua isn't set up yet. Fill in ${list} in Settings, then click Save.`;
}

/** Load settings from chrome.storage.sync, filling in defaults. */
function manapuaLoadSettings() {
  return chrome.storage.sync.get(MANAPUA_DEFAULTS);
}

/** Save a partial settings object to chrome.storage.sync. */
function manapuaSaveSettings(partial) {
  return chrome.storage.sync.set(partial);
}
