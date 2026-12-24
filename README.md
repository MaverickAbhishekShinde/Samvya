# Samvya

Think out loud. Remember it all.

Samvya is a voice-first learning notes app built with Expo (React Native, TypeScript) and Supabase + Google Gemini.

---

## Setup Guide (Step-by-Step)

Follow these steps in order. You can copy and paste every command.

### 1. Prerequisites

1. Install **Node.js** (v20 or newer) from [nodejs.org](https://nodejs.org/).
2. Install **Expo Go** on your phone:
   - iOS: App Store → search **Expo Go**
   - Android: Google Play Store → search **Expo Go**
3. Install app dependencies in this folder:

```bash
npm install
```

---

### 2. Create a Supabase Project (Free Tier works)

1. Go to [supabase.com](https://supabase.com/) and sign in.
2. Click **New project**.
3. Choose an organization, enter **Name**: `samvya`, set a strong **Database Password** (save it somewhere safe), pick the region closest to you, and click **Create new project**.
4. Wait ~1–2 minutes for the project to finish provisioning.
5. In your Supabase dashboard, go to **Project Settings** (gear icon at bottom left) → **Data API** (or **API**):
   - Copy the **Project URL** (looks like `https://abcdefghijklmno.supabase.co`).
   - Copy the **anon / public** key.
6. In this project folder, create a `.env` file by copying `.env.example`:

```bash
cp .env.example .env
```

7. Open `.env` and paste your values:

```env
EXPO_PUBLIC_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
EXPO_PUBLIC_SUPABASE_ANON_KEY=YOUR_SUPABASE_ANON_KEY
```

---

### 3. Run the SQL Migrations

1. In your Supabase dashboard, click **SQL Editor** in the left sidebar.
2. Click **New query**.
3. Run the migration files in `supabase/migrations/` **in order**:
   - `supabase/migrations/001_initial.sql`
   - `supabase/migrations/002_v2_topics_chat.sql`
   - `supabase/migrations/003_backfill_todo_topics.sql`
   - `supabase/migrations/004_conversation_summary.sql`
4. Copy each file's contents, paste it into the SQL Editor, and click **Run**.
5. Confirm each finishes with **Success**.

*(Optional for faster sign-up testing: in Supabase **Authentication** → **Providers** → **Email**, you can toggle **Confirm email** off so new accounts log in immediately without waiting for a confirmation email.)*

---

### 4. Get a Google Gemini API Key

1. Go to [aistudio.google.com/apikey](https://aistudio.google.com/apikey) and sign in with your Google account.
2. Click **Create API key** and copy the key.
3. Keep it private — it will only live on Supabase Edge Functions, never in the mobile app.

---

### 5. Set Supabase Secrets & Deploy Edge Functions

*(The Edge Functions `process-note` and `find-connections` will be added in Phases 5 and 7.)*

1. Log in to the Supabase CLI and link your project (replace `YOUR_PROJECT_REF` with the ID from your Project URL, e.g. `abcdefghijklmno`):

```bash
npx supabase login
npx supabase link --project-ref YOUR_PROJECT_REF
```

2. Set your Gemini API key and model configuration secrets:

```bash
npx supabase secrets set GEMINI_API_KEY=YOUR_GEMINI_API_KEY
npx supabase secrets set GEMINI_MODEL=gemini-3.8-flash
npx supabase secrets set GEMINI_EMBED_MODEL=gemini-embedding-001
npx supabase secrets set EMBED_DIM=768
```

3. Deploy the Edge Functions:

```bash
npx supabase functions deploy process-note
npx supabase functions deploy find-connections
npx supabase functions deploy summarize-topic
npx supabase functions deploy chat-reply
npx supabase functions deploy transcribe
npx supabase functions deploy wrap-up-conversation
```

---

### 6. Run the App on Your Phone (Expo Go)

1. Make sure your phone and computer are on the **same Wi-Fi network**.
2. Start the Expo dev server:

```bash
npx expo start
```

3. Scan the QR code shown in your terminal:
   - **iPhone**: Open the built-in **Camera** app and point it at the QR code, then tap the Expo Go banner.
   - **Android**: Open **Expo Go** and tap **Scan QR code**.

*(If your Wi-Fi blocks local connections between devices, run `npx expo start --tunnel` instead.)*
