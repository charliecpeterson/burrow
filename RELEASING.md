# Releasing Burrow

## One-time setup: GitHub secrets

Go to **Settings → Secrets and variables → Actions** in the GitHub repo and add:

| Secret | Value |
|---|---|
| `APPLE_CERTIFICATE` | Base64-encoded `.p12` developer certificate |
| `APPLE_CERTIFICATE_PASSWORD` | Password for the `.p12` |
| `APPLE_SIGNING_IDENTITY` | e.g. `Developer ID Application: Charlie Peterson (XXXXXXXXXX)` |
| `APPLE_ID` | Your Apple ID email |
| `APPLE_PASSWORD` | App-specific password from [appleid.apple.com](https://appleid.apple.com) |
| `APPLE_TEAM_ID` | 10-character team ID from [developer.apple.com](https://developer.apple.com/account) |
| `KEYCHAIN_PASSWORD` | Any strong random string — used to create a temp keychain in CI |

If you already have these set up in another repo (e.g. Orbitron), copy the same values.
The secret names used here match the Tauri action defaults.

To export your certificate as base64:
```bash
# Export from Keychain Access as .p12, then:
base64 -i certificate.p12 | pbcopy
# Paste into the APPLE_CERTIFICATE secret
```

### Verify signing is configured

Before your first tagged release, run the **macOS Signing Check** workflow manually
from the Actions tab. It will validate every secret without running a full build.

---

## Cutting a release

1. Update `CHANGELOG.md` with what changed.

2. Bump the version in both files:
   - `src-tauri/tauri.conf.json` → `"version": "X.Y.Z"`
   - `package.json` → `"version": "X.Y.Z"`

3. Commit and tag:
   ```bash
   git add .
   git commit -m "release vX.Y.Z"
   git tag vX.Y.Z
   git push && git push --tags
   ```

4. GitHub Actions builds macOS arm64, macOS x86_64, and Linux (~10–15 min).

5. A **draft release** appears in the Releases tab. Review the artifacts, then publish.

---

## What the release contains

| File | Platform |
|---|---|
| `Burrow_X.Y.Z_aarch64.dmg` | macOS Apple Silicon |
| `Burrow_X.Y.Z_x86_64.dmg` | macOS Intel |
| `burrow_X.Y.Z_amd64.AppImage` | Linux x86_64 |

---

## Install script

The install script at `install.sh` is the recommended install method.
It auto-detects platform, downloads the right artifact, and sets up shell integration.

Users run:
```bash
curl -fsSL https://raw.githubusercontent.com/charliecpeterson/burrow/main/install.sh | bash
```

If you rename or restructure the release artifacts, update the `ARTIFACT_PATTERN`
patterns in `install.sh` to match.

---

## Tauri.conf.json notarization

To enable notarization (required for smooth Gatekeeper experience on macOS), add to
`src-tauri/tauri.conf.json` under `bundle`:

```json
"macOS": {
  "signingIdentity": null,
  "notarizationCredentials": null
}
```

`tauri-apps/tauri-action` reads the signing identity and Apple ID from the environment
secrets automatically — no hardcoded values needed in the config file.
