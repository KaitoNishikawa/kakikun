/* kakikun options page. */
/* global chrome, KAKIKUN_DEFAULTS, KAKIKUN_REQUIRED, kakikunLoadSettings, kakikunSaveSettings, kakikunSetupError */
'use strict';

/** The form's values as last loaded or saved (JSON of readForm()), to tell when there are unsaved edits. */
let savedSnapshot = null;

/** Fill the form from stored settings. */
async function loadForm() {
  const s = await kakikunLoadSettings();
  for (const [key, def] of Object.entries(KAKIKUN_DEFAULTS)) {
    const input = document.getElementById(key);
    if (!input) continue;
    if (typeof def === 'boolean') input.checked = !!s[key];
    else input.value = s[key];
  }
  markSaved();
}

/** True if the form differs from what's stored. */
function isDirty() {
  return savedSnapshot !== null && JSON.stringify(readForm()) !== savedSnapshot;
}

/** Show or clear the "Unsaved changes" signal in the footer. */
function updateDirty() {
  const dirty = isDirty();
  const saved = document.getElementById('saved');
  document.querySelector('footer').classList.toggle('dirty', dirty);
  if (dirty) {
    clearTimeout(updateDirty.savedTimer);
    saved.className = 'dirty';
    saved.textContent = 'Unsaved changes';
  } else if (saved.className === 'dirty') {
    saved.className = '';
    saved.textContent = '';
  }
}

/** Record the current form as saved and clear the unsaved signal. */
function markSaved() {
  savedSnapshot = JSON.stringify(readForm());
  updateDirty();
}

/** Save the form to storage. */
async function saveForm() {
  await kakikunSaveSettings(readForm());
  markSaved();
}

/** Read the form into a settings object (numbers parsed, booleans from checkboxes). */
function readForm() {
  const out = {};
  for (const [key, def] of Object.entries(KAKIKUN_DEFAULTS)) {
    const input = document.getElementById(key);
    if (!input) continue;
    if (typeof def === 'boolean') out[key] = input.checked;
    else if (typeof def === 'number') {
      const n = parseFloat(input.value);
      out[key] = Number.isFinite(n) ? n : def;
    } else out[key] = input.value.trim();
  }
  return out;
}

/** Send an AnkiConnect call through the service worker. */
function anki(action, params = {}) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage({ type: 'anki', action, params }, (res) => {
      if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
      else if (!res || !res.ok) reject(new Error(res ? res.error : 'No response'));
      else resolve(res.result);
    });
  });
}

/** Save, then check the connection and show the watched deck's newest note's fields. */
async function testConnection() {
  const out = document.getElementById('testOut');
  out.hidden = false;
  out.textContent = 'Testing… (Anki may ask you to allow Kakikun)';
  await saveForm();
  const s = await kakikunLoadSettings();
  try {
    const version = await anki('version');
    const decks = await anki('deckNames');
    const lines = [`Connected to AnkiConnect v${version}.`];
    if (!s.watchDeck) lines.push(`"${KAKIKUN_REQUIRED.watchDeck}" is empty. Your decks: ${decks.join(', ')}`);
    else lines.push(decks.includes(s.watchDeck) ? `Deck "${s.watchDeck}" found.` : `Deck "${s.watchDeck}" NOT found. Decks: ${decks.join(', ')}`);
    const ids = s.watchDeck ? await anki('findNotes', { query: `"deck:${s.watchDeck.replace(/"/g, '\\"')}"` }) : [];
    const info = ids.length ? (await anki('notesInfo', { notes: [Math.max(...ids)] }))[0] : null;
    const names = info ? Object.keys(info.fields) : null;
    if (info) lines.push(`Newest note type: "${info.modelName}", fields: ${names.join(', ')}`);
    for (const key of ['sentenceField', 'audioField']) {
      const f = s[key];
      if (!f) lines.push(`"${KAKIKUN_REQUIRED[key]}" is empty.`);
      else if (names) lines.push(names.includes(f) ? `Field "${f}" OK.` : `Field "${f}" is NOT on that note type.`);
    }
    const setupError = kakikunSetupError(s);
    if (setupError) lines.push('', setupError);
    out.textContent = lines.join('\n');
  } catch (e) {
    out.textContent = `Error: ${e.message}`;
  }
}

document.getElementById('save').addEventListener('click', async () => {
  await saveForm();
  const saved = document.getElementById('saved');
  saved.className = '';
  saved.textContent = 'Saved.';
  clearTimeout(updateDirty.savedTimer);
  updateDirty.savedTimer = setTimeout(() => { if (!isDirty()) saved.textContent = ''; }, 2000);
});
// Any edit (typing, toggling, picking) re-checks the form against what's saved.
document.querySelector('main').addEventListener('input', updateDirty);
document.querySelector('main').addEventListener('change', updateDirty);
// Leaving with unsaved edits asks first (Chrome shows its own "Leave site?" prompt).
window.addEventListener('beforeunload', (e) => {
  if (isDirty()) e.preventDefault();
});
document.getElementById('test').addEventListener('click', testConnection);
// chrome:// pages can't be opened by following a normal link, but an extension can open them in a tab.
document.getElementById('shortcutsLink').addEventListener('click', (e) => {
  e.preventDefault();
  chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
});
loadForm();
