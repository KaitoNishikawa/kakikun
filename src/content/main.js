/* kakikun bootstrap: load settings, start the UI and media polling. */
/* global MP, chrome, kakikunLoadSettings, kakikunSaveSettings */
'use strict';

/** Persist a partial settings change. */
MP.saveSetting = function saveSetting(partial) {
  kakikunSaveSettings(partial).catch(() => {});
};

/** Start kakikun on this page. */
async function kakikunMain() {
  const adapter = MP.currentAdapter();
  if (!adapter) return;
  const settings = await kakikunLoadSettings();
  const app = new MP.App(adapter, settings);
  MP.app = app;

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg && msg.type === 'action-clicked') app.onActionClicked(msg);
    if (msg && msg.type === 'capture-armed') app.onCaptureArmed();
  });

  chrome.storage.onChanged.addListener(async (changes, area) => {
    if (area === 'sync') app.onSettingsChanged(await kakikunLoadSettings());
  });

  /** Poll the player for title/track/DRM changes every 1.5 s. */
  const pollMedia = async () => {
    try { await app.pollMedia(); } catch (e) { /* retry next tick */ }
    setTimeout(pollMedia, 1500);
  };
  pollMedia();
}

kakikunMain();
