/* Runs at document_start so kakikun's keyboard listener is registered on window before the site's own
 * (Netflix handles keys like Space itself; listeners on the same target run in registration order).
 * The real handler is installed later by ui.js as globalThis.kakikunKeyHandler. */
'use strict';

// keyup/keypress too: YouTube acts on some keys (like Space) when they're released, not pressed.
for (const type of ['keydown', 'keyup', 'keypress']) {
  window.addEventListener(type, (e) => {
    const handler = globalThis.kakikunKeyHandler;
    if (handler) handler(e);
  }, true);
}
