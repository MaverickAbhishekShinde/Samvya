# Deploying Samvya (Standalone Android Build)

This guide covers building a standalone Android APK for daily personal use via EAS Build.

## 1. One-time setup

1. Install or run EAS CLI and log in to your Expo account:
   ```bash
   npx eas-cli@latest login
   ```
2. Link this project to EAS (creates/updates `extra.eas.projectId` in `app.json`):
   ```bash
   npx eas-cli@latest init
   ```
3. Add the two public client environment variables to the `preview` (and `production`) EAS environment:
   ```bash
   npx eas-cli@latest env:create --name EXPO_PUBLIC_SUPABASE_URL --value "<your-supabase-url>" --environment preview --visibility plaintext
   npx eas-cli@latest env:create --name EXPO_PUBLIC_SUPABASE_ANON_KEY --value "<your-supabase-anon-key>" --environment preview --visibility plaintext
   ```
   > **Note:** Never add `SUPABASE_SERVICE_ROLE_KEY` or `GEMINI_API_KEY` to EAS client env vars. Those stay strictly in Supabase Edge Function secrets.

## 2. Build & install the Android APK

1. Start the cloud build using the `preview` profile (configured in `eas.json` to output an `.apk`):
   ```bash
   npx eas-cli@latest build --platform android --profile preview
   ```
2. When prompted to generate a new Android Keystore, choose **Yes**.
3. Once the build finishes, open the EAS build link or scan the QR code on your Android phone to download and install the APK (allow **"Install unknown apps"** if Android asks).

## 3. Rebuilding after changes

- **After JS/TS/UI changes only** (no native package or `app.json` plugin changes):
  Run the same build command again to get a fresh APK:
  ```bash
  npx eas-cli@latest build --platform android --profile preview
  ```
- **After adding native dependencies or changing `app.json` permissions/icons/plugins**:
  Always run a full `eas build`:
  ```bash
  npx eas-cli@latest build --platform android --profile preview
  ```
- **After changing Supabase Edge Functions or migrations**:
  Deploy them separately with Supabase CLI (`npx supabase db push --remote` / `npx supabase functions deploy <name>`); no APK rebuild is needed unless client API calls changed.
