# Fork TestFlight lane

The fork owner can run `.github/workflows/mobile-testflight-fork.yml` manually from `main`. The workflow builds with Expo and Xcode on a GitHub-hosted runner. It uses no EAS account. The example bundle ID below represents `IOS_BUNDLE_ID`.

## One-time Apple signing setup

The public App Store Connect API cannot attach an App Group to an App ID. Do this once in the Apple Developer portal before the first dispatch. The preflight checks the active App Store profiles.

1. Register the App Group `group.com.example.t4code`.
2. Register or confirm these explicit App IDs:
   - `com.example.t4code`
   - `com.example.t4code.widgets`
   - `com.example.t4code.sharing`
3. On each App ID, enable **App Groups**, open the capability's Configure/Edit panel, select `group.com.example.t4code`, and save. Selecting the capability checkbox alone is not enough.
4. On `com.example.t4code`, enable **Push Notifications**, **Associated Domains**, and **Sign in with Apple**.
5. Create or regenerate an active iOS **App Store** provisioning profile for each of the three App IDs after saving the App Group association. A profile created before the association can carry stale entitlements; regenerate or replace it.

The preflight checks bundle IDs, capabilities and profile contents. Xcode cloud signing may create development certificates, even on verification-only runs. A change to the team’s certificate list cannot prove which job created a certificate. The workflow warns before archiving and never lists or revokes team certificates. If you reach the certificate limit, have the team owner verify ownership and current use before any manual revocation.

## Protect the testflight environment

Create the `testflight` GitHub Actions environment. Allow only the exact `main` branch and no tags. Set the repository owner as the only required reviewer. Allow self-review so the owner can approve a manual dispatch. Disable administrator bypass.

Keep these three secrets exclusively in that environment. Add them only after the reviewed workflow is on `main`. Use a dedicated App Store Connect team key with the minimum access needed for preflight, cloud signing and the intended upload.

- `ASC_KEY_ID` — App Store Connect API key id.
- `ASC_ISSUER_ID` — App Store Connect API issuer id.
- `ASC_API_KEY_P8` — the complete `.p8` PEM contents, including the BEGIN/END lines.

Set the environment variables `IOS_BUNDLE_ID`, `ASC_APP_ID` (numeric), `IOS_APPLE_TEAM_ID` (10 characters) and `IOS_APP_NAME` (defaults to `T4 Code`).

Optional public variables for T3 Connect or Clerk sign-in include `T3CODE_CLERK_PUBLISHABLE_KEY`, `T3CODE_CLERK_JWT_TEMPLATE`, `T3CODE_RELAY_URL`, `EXPO_PUBLIC_CLERK_GOOGLE_WEB_CLIENT_ID`, `EXPO_PUBLIC_CLERK_GOOGLE_IOS_CLIENT_ID`, `EXPO_PUBLIC_CLERK_GOOGLE_ANDROID_CLIENT_ID`, and `EXPO_PUBLIC_CLERK_GOOGLE_IOS_URL_SCHEME`. These values are compiled into client apps and are not secrets. Leave them empty for a direct-connect build with cloud sign-in disabled.

## TestFlight distribution

Uploading an IPA does not by itself make it installable. Create one internal TestFlight group for the app with access to all builds, then add the App Store Connect users who should test it. Internal builds do not require Beta App Review. For example, use a group named `Internal` with automatic access to all builds.

## Running

Dispatch **Fork iOS TestFlight** on `main`. Leave `build_number` blank to use the highest numeric build in App Store Connect plus one. The default `upload=false` still signs and verifies the IPA. The job discards build outputs on completion. Only an explicit `upload=true` sends a verified IPA to internal TestFlight.

Before approving, verify the workflow path, the full SHA and upload choice in the run title. Review that commit, including dependency and build scripts. Reject any other workflow requesting this environment. Dispatch again if the branch moved or a retry is needed.

The lane forces the production iOS bundle identifier, display name, team id, version, and build number for the fork app. Expo OTA updates are disabled because no fork-owned EAS project exists.

The preflight uses a temporary key file and removes it before dependency installation, Expo prebuild and CocoaPods. The frozen install explicitly includes the mobile, client-runtime and shared dependency trees so Expo has their workspace links. Signing restores the file on the same runner. Xcode executes build phases while signing, so those phases and their dependencies must be trusted. No workflow artifact is published.

Final verification unpacks the IPA and fails unless the main app and both app extensions:

- have an Apple/iPhone Distribution signature for the configured team with `get-task-allow` false;
- embed an unexpired provisioning profile for the same team and bundle id;
- include `group.com.example.t4code` in both signed and profile app-group entitlements;
- keep every signed entitlement within what the embedded profile allows, including Apple wildcard entries.

The main app must also keep its keychain access group, Sign in with Apple, the three associated domains, and `aps-environment=production` in both the signature and embedded profile.
