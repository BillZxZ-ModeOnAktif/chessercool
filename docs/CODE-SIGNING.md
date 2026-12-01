# Code signing and SmartScreen

**The portable .exe produced by this project is not digitally signed.** No certificate is configured in `electron-builder.config.cjs` or in the workflows, and the project does not claim otherwise.

Consequence: Windows SmartScreen may show *"Windows protected your PC / Unknown publisher"* the first time you run the file, and download managers may flag it. Reputation builds over time with downloads, but a signature is the real fix.

## Verifying a download without a signature
Compare the SHA-256 of the file with `SHA256SUMS.txt` on the same GitHub Release (`Get-FileHash <file> -Algorithm SHA256`). The release workflow writes `SHA256SUMS.txt` from the built file. Note that the self-updater trusts that same file, so a signature would add real authenticity: it is the recommended next step.

## Adding signing later (maintainers)
Obtain a code-signing certificate (OV/EV, or a cloud signing service such as Azure Trusted Signing), store it as encrypted GitHub secrets, and configure `win.signtoolOptions` / the signing provider in `electron-builder.config.cjs` plus a signing step in `.github/workflows/release.yml`. Only after the release workflow produces a signed executable and `Get-AuthenticodeSignature` reports *Valid* should the README and release notes describe it as signed.
