/**
 * electron-builder configuration → a single portable executable `ChessVisionAI-<version>-portable.exe` (no installer).
 *
 * Code signing: NOT configured. No certificate is referenced here, so the executable is unsigned and Windows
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
  artifactName: 'ChessVisionAI-${version}-portable.${ext}',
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
    target: [{ target: 'portable', arch: ['x64'] }],
    icon: 'build/icon.png',
    // No `certificateFile` / `signtoolOptions`: unsigned on purpose until a real certificate is available.
  },
  // Portable target: one self-extracting .exe, nothing is installed or registered. Settings/history live in
  // %APPDATA%/Chess Vision AI and are not removed by deleting the .exe.
  portable: { artifactName: 'ChessVisionAI-${version}-portable.exe' },
  publish: [{ provider: 'github', owner, repo: name, releaseType: 'release' }],
};
