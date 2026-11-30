/**
 * electron-builder configuration → NSIS installer `CHESS-VISION-AI-Setup-<version>.exe`.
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
  artifactName: 'CHESS-VISION-AI-Setup-${version}.${ext}',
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
    oneClick: false,
    perMachine: false,
    allowElevation: true,
    allowToChangeInstallationDirectory: true,
    createDesktopShortcut: false, // asked during installation instead (build/installer.nsh)
    createStartMenuShortcut: true,
    shortcutName: 'Chess Vision AI',
    runAfterFinish: true,
    license: 'build/license.txt',
    include: 'build/installer.nsh',
    // User data (settings, history, learned templates, logs) lives in %APPDATA%\Chess Vision AI and is never removed.
    deleteAppDataOnUninstall: false,
    differentialPackage: true,
  },
  publish: [{ provider: 'github', owner, repo: name, releaseType: 'release' }],
};
