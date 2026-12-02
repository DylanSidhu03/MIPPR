# Storage: Google Drive instead of Supabase

**Decision (user, December 1, 2026):** results are saved to **Google Drive**, not Supabase. Sign-in is **optional**: anyone can measure and download without an account; signing in with Google adds **Save to Google Drive** (a folder in the user's own Drive) and **Share with the lab** (gives the lab's Google account read access to that folder).

This replaces the Drive spec's earlier plan (CLAUDE.md v0.6: "store data in Supabase, agreed with advisor"). The project owner made this call; the Drive `CLAUDE.md` should be updated to match, so the two don't conflict.

## Drive vs Supabase

| | Google Drive (chosen) | Supabase (the earlier plan) |
|---|---|---|
| **Cost** | Free. Each user's own 15 GB; the lab's account only holds what is shared with it. No project quota to run out. | Free tier: 500 MB database, 1 GB file storage, for the whole project. Full photos would fill it quickly. |
| **Keeping it running** | Nothing to run. Google keeps it up. | Free projects **pause after a week without activity** and must be restored by hand; someone has to watch it. |
| **Setup and upkeep** | One Google Cloud project with an OAuth client ID (about 10 minutes, below). No database, no tables, no security rules to maintain. | Database schema, Row Level Security on every table, auth settings, storage buckets, migrations, backups. |
| **Who owns the data** | The user. Their photos and results stay in their own Drive; they choose to share with the lab, and can take access away again. | The project. Everything sits in one database the lab controls. |
| **Privacy** | The app can only see files it created (`drive.file`), never the rest of someone's Drive. Nothing goes anywhere the user didn't pick. | All contributors' data in one place; the access rules must be right, or data leaks between users. |
| **Familiarity** | Lab members and community scientists already use Google Drive; files open in Sheets and the Drive viewer. | Needs the app (or SQL) to look at the data. |
| **Collecting training data** | **Harder.** Data is spread over many people's Drives; the lab only sees folders people chose to share, and has to copy them together for each retraining. | **Easy.** All labels and corrections land in one database, ready to export. |
| **Searching and counting across users** | **Not possible** from the app: no "all particles from every lab" query. The lab works from the shared folders' CSVs. | SQL queries across everything (e.g. all foam particles, all labels by experts). |
| **Review history** | Each save is a snapshot: `run.json` holds the decisions. No live record of every change across saves. | A `labels` table can keep every decision, by whom and when. |
| **Reviewer identity** | The Google account's name fills in the reviewer; the role (expert or community) is still chosen by the user, not checked. | Supabase Auth with roles the lab assigns, so "expert" can be enforced. |
| **Needs a Google account** | Only to save or share. Measuring and downloading work without one. | Its own sign-in (email or providers). |
| **Limits** | Google Drive API quotas are generous for this use (thousands of requests per user per minute). Uploads over 5 MB use resumable uploads. | Free-tier bandwidth and request limits. |
| **Lock-in** | Plain files (CSV, PNG, JSON) in folders: nothing to migrate. | Data in Postgres; exportable, but tied to the schema. |

**Phone as the camera:** the computer's QR code carries a random pairing code; the phone sends each photo to `MIPPR/Inbox` with that code as an app property, and the computer looks for photos with the code every 3 seconds (Drive query `appProperties has {key='pair' and value=…}`). Both must be signed in to the same Google account, because the app can only see files in that account's Drive that it made itself. The photos are moved to the Drive bin once measured.

**Gathering what was shared:** `python training/gather_shared.py SHARED_FOLDERS... --out SNAPSHOT` turns the folders downloaded from the lab's "Shared with me" into one versioned snapshot (newest save of each photo wins), ready for `training/build_dataset.py --runs SNAPSHOT/saves`.

**In short:** Drive costs nothing to run and keeps data with the people who made it, which suits a free tool for community scientists. The price is that the lab must gather shared folders itself before each retraining, and cannot query across everyone's data. If that becomes the bottleneck (v4, label contributions at scale), a central store can be added later. Drive folders of plain CSVs and PNGs migrate easily.

## What a save looks like

```
My Drive/
  MIPPR/
    S042 2026-12-01 14-05/        one folder per save: sample IDs and the time (UTC)
      particles.csv               photo_file and crop_file name files in this folder
      summary.csv
      run.json                    settings, scale, photo checks and every review decision
      NOTE.txt
      summary.html
      photo1.jpg, photo2.jpg ...  the original photos (unless "Include the original photos" is unticked)
      overlays/S042-P01_overlay.png ...
      crops/S042-P01-B4.png ...
```

**Share with the lab** gives the lab's account (`LAB_SHARE_EMAIL`) read access to that one folder, after the user ticks that they may share the photos and agree to CC BY 4.0. Google emails the lab a link. The user can remove access in Drive at any time. The consent wording is provisional until consent terms are agreed (docs/PIPELINE.md, part 9).

## How it works

- `web/src/storage/google.js`: Google Identity Services (token model) in the browser gives a one-hour access token; the Drive REST API is called directly with it. No server, no client secret: the OAuth client ID is public by design.
- Scopes: `drive.file` (only files the app created) and `openid email profile` (to fill in the reviewer's name). `drive.file` is one of Google's non-sensitive scopes, so the app shouldn't need Google's security assessment.
- The token is kept in `sessionStorage` (this browser tab only) so the sign-in carries from the main page to the app page; it expires after an hour. **Sign out** forgets and revokes it.
- The site's security policy allows only Google's sign-in script and frame (`accounts.google.com/gsi/`) and the Drive API (`www.googleapis.com`) besides the site itself (`scripts/build_site.mjs`).
- The browser test (`web/scripts/smoke_ui.mjs`) stands in for Google: it signs in with a test token, saves, and checks every file and the share request.

## One-time setup (project owner)

Until this is done the site says "Google sign-in isn't set up on this site yet", and measuring and downloading work as before.

1. Go to **console.cloud.google.com**, sign in with the account that should own the project, and **create a project** (e.g. "MIPPR").
2. **APIs & Services → Library**: enable the **Google Drive API**.
3. **APIs & Services → OAuth consent screen** (Google Auth Platform → Branding / Audience / Data access):
   - User type **External**. App name "MIPPR", support email, and the site's address as the home page.
   - Data access (scopes): add `.../auth/drive.file`, `openid`, `.../auth/userinfo.email`, `.../auth/userinfo.profile`.
   - While the app is in **Testing**, only the test users you list can sign in (up to 100). When ready, press **Publish app**. With only these non-sensitive scopes Google should not require a security review; it may ask to verify the app's name and home page.
4. **APIs & Services → Credentials → Create credentials → OAuth client ID**, type **Web application**:
   - Authorised JavaScript origins: `https://mippr.dgsidhu.workers.dev` (and any custom domain later; `http://localhost:8000` for local testing if wanted). No redirect URIs are needed.
5. Copy the **Client ID** (ends in `.apps.googleusercontent.com`) into `web/src/config.js` as `GOOGLE_CLIENT_ID`, and the lab's Google account into `LAB_SHARE_EMAIL`. Both are public, not secrets. Push, and the site redeploys.
