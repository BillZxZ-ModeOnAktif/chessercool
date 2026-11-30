# Code signing and SmartScreen

**The installer produced by this project is not digitally signed.** No certificate is configured in `electron-builder.config.cjs` or in the workflows, and the project does not claim otherwise.

Consequence: Windows SmartScreen may show *"Windows protected your PC / Unknown publisher"* the first time you run the installer, and download managers may flag it. Reputation builds over time with downloads, but a signature is the real fix.

## Verifying a download without a signature
Compare the SHA-256 of the file with `SHA256SUMS.txt` on the same GitHub Release (`Get-FileHash <file> -Algorithm SHA256`). The release workflow also verifies that `latest.yml` carries the correct SHA-512 of the installer.

## Adding signing later (maintainers)
Obtain a code-signing certificate (OV/EV, or a cloud signing service such as Azure Trusted Signing), store it as encrypted GitHub secrets, and configure `win.signtoolOptions` / the signing provider in `electron-builder.config.cjs` plus a signing step in `.github/workflows/release.yml`. Only after the release workflow produces a signed installer and `Get-AuthenticodeSignature` reports *Valid* should the README and release notes describe it as signed.
