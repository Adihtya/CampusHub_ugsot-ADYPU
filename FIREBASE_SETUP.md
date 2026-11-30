# Firebase Setup Guide · CampusHub

CampusHub is built on Next.js 16 and Google Firebase (Cloud Firestore and Firebase Authentication).

---

## 1. Quick Start (Using Pre-Configured Defaults)

CampusHub includes pre-configured fallback configuration for the `campus-hub26` project in `lib/firebase.ts`. You can run the application immediately without creating a new Firebase project:

```bash
# 1. Install dependencies
npm install

# 2. Seed initial sample data to Firestore
npm run seed:firestore

# 3. Start local development server
npm run dev
```

Visit [http://localhost:3000](http://localhost:3000).

---

## 2. Using Your Own Firebase Project

If you prefer to connect your own Firebase project, follow these steps:

### Step 1: Create a Firebase Project
1. Go to the [Firebase Console](https://console.firebase.google.com/).
2. Click **Add project** and follow the prompts to create a new project (e.g. `campushub-ugsot`).
3. Under Project Overview, click the **Web icon** (`</>`) to register a Web App.
4. Copy the `firebaseConfig` object values provided by the console.

### Step 2: Configure Environment Variables
Copy `.env.example` to `.env.local`:

```bash
cp .env.example .env.local
```

Fill in your Firebase credentials in `.env.local`:

```env
NEXT_PUBLIC_FIREBASE_API_KEY=your_api_key_here
NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=your_project_id.firebaseapp.com
NEXT_PUBLIC_FIREBASE_PROJECT_ID=your_project_id
NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET=your_project_id.firebasestorage.app
NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID=your_messaging_sender_id
NEXT_PUBLIC_FIREBASE_APP_ID=your_app_id
NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID=your_measurement_id
NEXT_PUBLIC_FIREBASE_DATABASE_ID=default
```

*(Note: `.env.local` is git-ignored by `.gitignore` to protect your secrets).*

---

### Step 3: Enable Firebase Authentication
1. In Firebase Console, navigate to **Build** -> **Authentication**.
2. Click **Get Started**.
3. Under **Sign-in method**, enable:
   - **Email/Password** (Email link optional).
   - **Google** (Configure support email and save).
4. Under **Settings** -> **Authorized domains**, add:
   - `localhost`
   - Your production domains (e.g. `your-app.vercel.app`).

---

### Step 4: Create Cloud Firestore Database
1. In Firebase Console, navigate to **Build** -> **Firestore Database**.
2. Click **Create database**.
3. Select your preferred database location (e.g., `asia-south1` or `us-central1`).
4. Choose **Start in production mode**.

---

### Step 5: Deploy Security Rules
The repository contains hardened, production-ready security rules in [firestore.rules](./firestore.rules).

#### Option A: Using Firebase CLI (Recommended)
```bash
# Install Firebase CLI if not already installed
npm install -g firebase-tools

# Log in to your Google/Firebase account
firebase login

# Use your project
firebase use your_project_id

# Deploy Firestore rules
firebase deploy --only firestore:rules
```

#### Option B: Via Firebase Console
1. Open the [firestore.rules](./firestore.rules) file in this repository.
2. In the Firebase Console, go to **Firestore Database** -> **Rules** tab.
3. Paste the entire content and click **Publish**.

---

### Step 6: Seed Firestore Collections
Populate your database with the initial profiles, event categories, noticeboard items, and opportunity boards:

```bash
npm run seed:firestore
```

This creates and populates the following Firestore collections:
- `system_meta`
- `profiles`
- `events`
- `event_registrations`
- `event_attendance`
- `event_teams`
- `forum_posts`
- `projects`
- `mentors`
- `mentorship_sessions`
- `opportunities`
- `leaderboard_cache`
- `certificates`
- `noticeboard_events`

---

## 3. Promoting an Admin / Organizer

Admins can manage events, update other user profiles, and promote/demote user roles at `/admin`.

### Method A: Web UI Admin Panel
Any existing admin can navigate to `/admin` and use the **User Role & Profile Management** section to promote any student to `admin` or `organizer` with a single click.

### Method B: Firestore Console
1. Go to **Firestore Database** -> **Data** tab.
2. Select the `profiles` collection.
3. Find your user's document (or create one matching your Auth UID).
4. Update or set field:
   - `role`: `"admin"` or `"organizer"`

---

## 4. Vercel Deployment

When deploying to Vercel:
1. Go to your Vercel Project -> **Settings** -> **Environment Variables**.
2. Add all the `NEXT_PUBLIC_FIREBASE_*` environment variables from `.env.local`.
3. Under Firebase Console -> **Authentication** -> **Settings** -> **Authorized domains**, ensure your Vercel domain (e.g., `campus-hub-ugsot-adypu-eight.vercel.app`) is added to the authorized list.
