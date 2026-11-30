# Updates

## How it works
- The app uses `electron-updater` with the **GitHub provider fixed in code** (owner/repo from `repo.config.json`). There is no user-editable feed URL and no other host.
- It reads `latest.yml` from the repository's latest GitHub Release, compares versions as strict semver and only ever offers a **newer** version. Downgrades are disabled. Pre-releases are only offered if you opt in.
- It **asks before downloading** (unless you enable *Download updates automatically*) and **asks before restarting**; nothing is installed silently or on quit.
- The installer's SHA-512 listed in `latest.yml` is verified by electron-updater before installation.
- User data lives in `%APPDATA%\Chess Vision AI`, outside the install folder, and is not touched. Database changes between versions are append-only migrations.
- Updates are disabled in development builds and while the repository owner is still the placeholder `OWNER`.

## Publishing an update (maintainers)
1. Bump `version` in `package.json`, update `CHANGELOG.md`.
2. `git tag vX.Y.Z && git push origin vX.Y.Z`.
3. The Release workflow builds and publishes `CHESS-VISION-AI-Setup-X.Y.Z.exe`, `.blockmap`, `latest.yml`, `SHA256SUMS.txt`.

## Testing an update end to end
Install version A from a release, publish version B (> A), start A → *Settings → Check for updates*. This has **not** been exercised against a real GitHub release yet (see [STATUS.md](STATUS.md)); the update *policy* is unit-tested with a fake updater.
