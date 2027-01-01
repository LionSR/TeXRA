# Desktop Signing CI

The desktop installer jobs can sign release artifacts when the repository
secrets are configured. Local packaging (`electron-builder.yml`) works without
these secrets and produces unsigned artifacts for development.
`packages/desktop/electron-builder.signed.config.mjs` always signs: the
installer job's `Verify signing secrets` step chooses it only when a platform's
secrets are complete, and run without a signing identity or the Azure settings
it fails rather than building unsigned.

## macOS

The macOS installer job signs and notarizes with the signed config when it
finds both a Developer ID certificate and an App Store Connect API key. Both
the app and the DMG are notarized and stapled; the zip carries the stapled app.

Required certificate secrets:

- `DESKTOP_MACOS_CSC_LINK` - base64, `file://`, HTTPS, or path value for the
  exported Developer ID Application certificate.
- `DESKTOP_MACOS_CSC_KEY_PASSWORD` - password for `DESKTOP_MACOS_CSC_LINK`.

Required notarization secrets (an App Store Connect API key):

- `DESKTOP_MACOS_APPLE_API_KEY` - contents of the downloaded `.p8` API key.
- `DESKTOP_MACOS_APPLE_API_KEY_ID`
- `DESKTOP_MACOS_APPLE_API_ISSUER`

## Windows

The Windows installer job signs with Azure Trusted Signing when all Azure
configuration and service-principal secrets are present.

Required Azure Trusted Signing configuration secrets:

- `DESKTOP_WINDOWS_AZURE_TRUSTED_SIGNING_PUBLISHER_NAME`
- `DESKTOP_WINDOWS_AZURE_TRUSTED_SIGNING_ENDPOINT`
- `DESKTOP_WINDOWS_AZURE_TRUSTED_SIGNING_CERTIFICATE_PROFILE_NAME`
- `DESKTOP_WINDOWS_AZURE_TRUSTED_SIGNING_ACCOUNT_NAME`

Required Azure authentication secrets:

- `DESKTOP_WINDOWS_AZURE_TENANT_ID`
- `DESKTOP_WINDOWS_AZURE_CLIENT_ID`
- `DESKTOP_WINDOWS_AZURE_CLIENT_SECRET`

The service principal must have permission to use the Trusted Signing
certificate profile.

## Automatic updates

The desktop reads public `desktop-vX.Y.Z` and `desktop-vX.Y.Z-preview.N` releases in
`LionSR/TeXRA`. Dispatch on the matching `v` tag with the installer and publish
inputs enabled. The publish job checks the source commit and release channel,
then uses the workflow token to publish a separate desktop tag. Publishing
requires macOS signing. With no Windows credentials, leave
`require_desktop_signing` off to publish macOS and Linux alone. Incomplete
credentials still fail the build. The workflow refuses to replace an existing
desktop tag because clients may already have cached its installer or metadata.

Keep the update metadata beside the installer on the same tag, including for
previews. The packaged smoke test checks the version, size and SHA-512
before upload. The desktop selects a tag before it reads the platform file.

| Installation   | Metadata           | Update payload                   |
| -------------- | ------------------ | -------------------------------- |
| Signed macOS   | `latest-mac.yml`   | Universal ZIP and its block map  |
| Linux AppImage | `latest-linux.yml` | x86-64 AppImage                  |
| Signed Windows | `latest.yml`       | NSIS installer and its block map |

macOS verifies the app signature before reporting the update ready. The
signed Windows build embeds the publisher for signature verification. Linux
AppImages rely on the public release over HTTPS and the checksum in its
metadata. The Debian package stays under package manager control.

## Verification

Run the installer job manually from GitHub Actions with
`run_desktop_installers` and `require_desktop_signing` enabled before relying
on signed beta artifacts. With
`require_desktop_signing` enabled, CI fails fast if any required secret is
missing or only partially configured.

Without `require_desktop_signing`, CI uses signed configuration only when a
complete secret set is available. If no signing secrets are present, the jobs
continue producing unsigned installer artifacts for development validation.

## Failure Modes

- Missing or partial macOS or Windows secrets fail in the `Verify signing secrets` step of that platform's installer job when signing is required, or whenever a partial secret set is present.
- Apple notarization failures surface during the Electron Builder package step.
  Check Apple API key, issuer, team, bundle identifier, and Developer ID
  certificate validity.
- Azure Trusted Signing failures surface during the Windows package step. Check
  the endpoint region, publisher name, certificate profile name, signing account
  name, service-principal credentials, and role assignment.
