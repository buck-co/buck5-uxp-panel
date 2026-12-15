# Private macOS beta distribution

Give testers the verified **CCX** and [artist guide](ARTIST_INSTALL.txt). Artists install through Creative Cloud Desktop. BUCK keeps the stable independent plugin ID `com.buck5.premiere.beta`. No Marketplace listing or artist UXP Developer Tool installation is needed. Adobe documents [independent distribution](https://developer.adobe.com/premiere-pro/uxp/plugins/distribution/independent-distribution/) and [installation via Creative Cloud or UPIA](https://developer.adobe.com/premiere-pro/uxp/plugins/distribution/install/).

Only release from `dist/artist` after a clean-Mac test. The ZIP and CCX in `dist/release` are development artifacts. The beta includes Apple silicon and Intel helpers. It requires BUCK5 Desktop and server access, including BUCK FFmpeg and ffprobe for MP4.

## Adobe deployment options

For a small pilot, distribute the verified CCX privately and let Creative Cloud Desktop install it. For a managed pilot, BUCK IT can create an [Adobe Admin Console managed package](https://developer.adobe.com/premiere-pro/uxp/plugins/distribution/enterprise-distribution/), enable the extensions folder, include UPIA and place the verified CCX in that folder before deployment. Verify the plugin itself on a pilot Mac because a successful package install can still omit a failed plugin.

Both routes keep the CCX private to BUCK. Use a location restricted to the authorized test group. Apple notarization checks only the two native macOS helpers. Neither route requires a public listing or a submission to Adobe Marketplace.

## One-time signing setup

1. In Xcode → Settings → Accounts, select the studio team and open Manage Certificates. Use **Developer ID Application** with its private key. Ask the BUCK Apple Developer Account Holder if creation is unavailable. [Apple certificate roles](https://developer.apple.com/help/account/certificates/create-developer-id-certificates/) and [Adobe hybrid requirements](https://developer.adobe.com/premiere-pro/uxp/plugins/hybrid-plugins/build/) cover this step. Use a currently valid certificate with a validity period of at least one year.
2. Run the following in Terminal from the repository. Replace the team and email placeholders. The team ID is the ten-character suffix in the identity name. The preflight checks the Xcode tool and certificate locally.

```sh
security find-identity -v -p codesigning
export BUCK5_TEAM_ID="YOURTEAMID"
bun run release:check
xcrun notarytool store-credentials buck5-uxp-panel --apple-id "YOUR_APPLE_ID_EMAIL" --team-id "$BUCK5_TEAM_ID"
```

Enter an Apple app-specific password only at the secure prompt. The profile stays in Keychain. Skip credential creation if this Mac already has that profile configured for the correct team. Set the same team ID in each release shell. Keep credentials out of the repository and chat.

## Prepare a release

1. Increment the package version for every distributed update. Build both helper architectures from the reviewed source and run tests. Set `UXP_SDK` to the Adobe Hybrid SDK directory.

```sh
bun run build:native --sdk "$UXP_SDK"
bun run test:native --sdk "$UXP_SDK"
bun test
bun run release:mac
```

2. The final command builds the beta, signs copies of both native helpers with a timestamp and hardened runtime, verifies their team and submits just those helpers in a ZIP to [Apple notarization](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution/). It waits for acceptance and records the submission ID and file hashes in an isolated attempt folder under `dist/signing`. For a rejection use `xcrun notarytool log SUBMISSION_ID --keychain-profile buck5-uxp-panel`. Do not distribute a failed attempt.
3. On the release Mac, use [Adobe UXP Developer Tool → Package](https://developer.adobe.com/uxp/guides/how-to/distribution/package/) with the exact signed manifest path printed by the command. Save the CCX outside the plugin directory. If a development copy has the same ID in UDT, unload it and remove that workspace entry before adding the staged manifest. Preserve the source files. Do not rebuild the staged plugin.
4. Run the printed verification command with the attempt directory and UDT output file.

```sh
bun run release:verify "/path/to/attempt-XXXXXX" "/path/to/BUCK5.ccx"
```

The verifier compares the CCX bytes for every expected file against the accepted build, checks the staged signatures and creates a fresh folder under `dist/artist` with the installer, instructions and SHA-256 checksum. Existing release folders are protected. Archive the attempt receipt separately with release records. The release scripts do not publish to Adobe Marketplace or send the CCX to artists.

## Acceptance and rollout

- On a test Mac without UDT, copy the installer from the intended private channel and verify `shasum -a 256 -c SHA256.txt` in the delivery directory. Follow INSTALL.txt without changing system security. Check both CPU architectures before offering both. Confirm the panel loads after a restart through BUCK5 Desktop.
- Test two mapped sequences with an empty AME queue and AME initially closed. Require one new project version, two verified OTIOs, two MOVs, and one MP4 when the other is unchecked. Repeat with AME already running. Check dependency opt-out and manual queue start. Confirm no Aquarium writes. Automatic start needs [Premiere 26.3 or later](https://developer.adobe.com/premiere-pro/uxp/ppro-reference/classes/encodermanager/).
- Confirm update and uninstall via Creative Cloud Desktop. If self-service installation is blocked by enterprise policy, ask IT to deploy the verified CCX with Adobe UPIA. Keep the last approved installer and checksum for rollback. Remove the newer plugin in Creative Cloud before reinstalling the earlier build.

## Local signing test

A current Developer ID with a validity period under one year can be used to test the signing and Apple submission workflow. It does not meet Adobe’s published distribution requirement. This path never creates an artist folder. Use it only for a local test with a team ID and notarization profile you are authorized to use.

After configuring the Keychain profile and exporting the matching team ID, run these commands from the repository. The second command uses your private key locally and submits only the two signed native helpers to Apple.

```sh
bun run package:beta
bun scripts/macos-release.ts test-sign
```

If the submission failed before upload because the profile was missing, set up the profile and run `bun scripts/macos-release.ts resume "/path/to/attempt-XXXXXX"` using the printed attempt directory. This submits the same signed archive again. If the connection dropped during upload, check `xcrun notarytool history --keychain-profile buck5-uxp-panel` first to avoid duplicate submissions.
