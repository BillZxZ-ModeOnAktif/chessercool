# Chrome extension and native messaging host

**Status: not part of this project.** This repository contains the desktop app only. There is no browser extension and no native messaging host here.

Why none is needed: Live capture uses Electron's `desktopCapturer` to take a picture of a window you choose and recognises the board from pixels. Nothing is read from the page,
so no extension is required. Adding one that reads a game site's DOM would make it easy to feed a game in progress to an engine, which conflicts with [FAIR-PLAY.md](FAIR-PLAY.md);
a contribution of that kind will not be accepted.

What this means for the installer and the updater:

* The installer registers **no** native messaging host and writes no Chrome registry keys, so there is nothing for the uninstaller to clean up there. It removes only the program
  files, its Start-menu entry and the optional desktop shortcut; your data folder is left alone.
* The desktop updater updates **only the desktop app**. It does not and cannot update a browser extension.

If an optional, fair-play-compatible extension is ever added, it must be a **separate component**: its own folder and version number, its own release or store listing, updates delivered by the
browser's extension mechanism (not by this app's updater), and a native host manifest registered under an app-specific name in `HKCU\Software\Google\Chrome\NativeMessagingHosts\` by the installer
and removed again by the uninstaller (only that one key). None of that exists today.
