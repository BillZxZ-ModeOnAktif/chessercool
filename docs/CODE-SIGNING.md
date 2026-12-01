# Code signing and SmartScreen

**The installer (`ChessVisionAI-Setup-x.x.x.exe`) produced by this project is not digitally signed.** No certificate is configured in `electron-builder.config.cjs` or in the workflows, and the project does not claim otherwise.

Consequence: Windows SmartScreen may show *"Windows protected your PC / Unknown publisher"* the first time you run the file, and download managers may flag it. Reputation builds over time with downloads, but a signature is the real fix.

## Verifying a download without a signature
Compare `Get-FileHash <file> -Algorithm SHA256` with the hash printed in the release workflow's summary. The in-app updater checks the SHA-512 in `latest.yml` from the same release, so it detects corruption but not a compromised release; a signature would add real authenticity and is the recommended next step.

## Adding signing later (maintainers)
Obtain a code-signing certificate (OV/EV, or a cloud signing service such as Azure Trusted Signing), store it as encrypted GitHub secrets, and configure `win.signtoolOptions` / the signing provider in `electron-builder.config.cjs` plus a signing step in `.github/workflows/release.yml`. Only after the release workflow produces a signed executable and `Get-AuthenticodeSignature` reports *Valid* should the README and release notes describe it as signed.
