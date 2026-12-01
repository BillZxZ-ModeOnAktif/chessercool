/**
 * electron-builder configuration → NSIS installer `ChessVisionAI-Setup-<version>.exe` (+ `.blockmap` and `latest.yml` for electron-updater).
 *
 * Code signing: NOT configured. No certificate is referenced here, so the installer is unsigned and Windows
 * SmartScreen may warn on first run (see docs/CODE-SIGNING.md). Do not describe the build as signed unless a real
 * certificate has been added to the release workflow.
 */
const fs = require('node:fs');
const path = require('node:path');

const repo = JSON.parse(fs.readFileSync(path.join(__dirname, 'repo.config.json'), 'utf8'));
// In CI the workflow runs `npm run configure:repo`, so repo.config.json already matches GITHUB_REPOSITORY.
const [envOwner, envRepo] = (process.env.GITHUB_REPOSITORY || '').split('/');
const owner = envOwner || repo.owner;
const name = envRepo || repo.repo;

module.exports = {
  appId: 'com.chessvisionai.app',
  productName: 'Chess Vision AI',
  copyright: 'Copyright © Chess Vision AI contributors. Licensed under GPL-3.0-or-later.',
  artifactName: 'ChessVisionAI-Setup-${version}.${ext}',
  directories: { output: 'release', buildResources: 'build' },
  files: [
    'dist/**/*',
    'dist-electron/**/*',
    'package.json',
    '!**/*.map',
    '!**/node_modules/**/{test,tests,__tests__,docs,example,examples}/**',
  ],
  // The engine lives next to the app (not inside app.asar) so it can be spawned as a separate process.
  extraResources: [
    { from: 'resources/engine', to: 'engine', filter: ['**/*'] },
    { from: 'LICENSE', to: 'licenses/LICENSE.txt' },
    { from: 'THIRD_PARTY_LICENSES.md', to: 'licenses/THIRD_PARTY_LICENSES.md' },
    // Only for the Windows update test build (CVA_E2E_BUILD=1, see .github/workflows/e2e-installer.yml): allows a local test feed.
    // Release builds never contain this file, so they only ever talk to GitHub Releases.
    ...(process.env.CVA_E2E_BUILD ? [{ from: 'build/e2e-feed.json', to: 'e2e-feed.json' }] : []),
  ],
  asar: true,
  compression: 'normal',
  forceCodeSigning: false,
  win: {
    target: [{ target: 'nsis', arch: ['x64'] }],
    icon: 'build/icon.png',
    // No `certificateFile` / `signtoolOptions`: unsigned on purpose until a real certificate is available.
  },
  nsis: {
    oneClick: false,                          // classic wizard: welcome, license, folder, progress, finish
    perMachine: false,                        // per-user by default: %LOCALAPPDATA%\Programs\Chess Vision AI, no admin rights needed
    allowToChangeInstallationDirectory: true,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    shortcutName: 'Chess Vision AI',
    runAfterFinish: true,                     // "Run Chess Vision AI" checkbox on the finish page
    license: 'build/license.txt',
    // User data (settings, history, learned templates, logs) lives in %APPDATA%\Chess Vision AI and is never removed.
    deleteAppDataOnUninstall: false,
    // The .blockmap is still produced and published (electron-updater metadata), but the app always downloads the whole installer:
    // differential downloads are not verified here (UpdaterService sets disableDifferentialDownload).
    differentialPackage: true,
  },
  publish: [{ provider: 'github', owner, repo: name, releaseType: 'release' }],
};
