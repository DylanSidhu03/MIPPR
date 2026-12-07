# Maintaining MIPPR

For whoever looks after the app once the practicum ends (open question 7 in `CLAUDE.md`: who maintains it, reviews contributed labels and runs retraining). It lists every account the app depends on, the routine jobs and how to hand the project over. Everything here is free; nothing has a bill to pay.

The details of each piece are in its own document; this page says what exists and where to look.

## The accounts

| What | Account | Used for | Set up in |
|---|---|---|---|
| **GitHub** repository `DylanSidhu03/MIPPR` | the project owner's GitHub account (decided November 18, 2026) | the code, the issues (the task plan), the tests (GitHub Actions), releases | — |
| **Cloudflare** Worker `mippr` | the project owner's Cloudflare account (Workers Free plan) | serving the site at https://mippr.dgsidhu.workers.dev and the phone-camera relay | [HOSTING.md](HOSTING.md) |
| **Google account** `mippr.microplastics@gmail.com` | the project's own account, not a person's | receives "Share with the lab" folders; owns the Google Cloud project and the feedback form | — |
| **Google Cloud** project "MIPPR" | owned by the project's Google account | the OAuth client for "Sign in with Google" (`GOOGLE_CLIENT_ID` in `web/src/config.js`), the Drive API, the consent screen | [STORAGE.md](STORAGE.md) |
| **Google Form** for feedback | owned by the project's Google account | the feedback box on the site; answers in the form's Google Sheet (`FEEDBACK_FORM` in `web/src/config.js`) | [FEEDBACK.md](FEEDBACK.md) |
| **Zenodo** (later) | the lab's | a citable DOI for each released dataset snapshot and app version | — |

Keep the Google account's password and recovery options with the lab (not with one student), and turn on two-step verification with more than one person able to sign in. Nothing secret is in the repository: the OAuth client ID and the lab's address are public by design.

### The Google consent screen

Google shows the app's name, home page and privacy policy when someone signs in. In Google Cloud → **Google Auth Platform → Branding**:

- Home page: `https://mippr.dgsidhu.workers.dev/`
- Privacy policy: `https://mippr.dgsidhu.workers.dev/privacy.html` ([web/privacy.html](../web/privacy.html))
- Authorised domain: `dgsidhu.workers.dev` (or the custom domain, if one is added)

Scopes are only `drive.file`, `openid`, `email` and `profile`, which Google treats as non-sensitive, so publishing the app (Audience → **Publish app**) needs no security review. While it is in *Testing*, only listed test users can sign in.

**If the site's address changes** (a custom domain, or a new Cloudflare account): add the new address to the OAuth client's *Authorised JavaScript origins*, update the consent screen links above, `docs/HOSTING.md`, the README and `CLAUDE.md`. Old addresses can stay listed until nobody uses them.

## How a change reaches the site

1. Work on a development branch (`claude/repo-access-600pt5` today). `main` holds the stable version (December 2, 2026).
2. Every push runs the tests (`.github/workflows/tests.yml`): the Python pipeline, validation and training tests, the browser parity tests, the app in a real browser (also on the built site under its security headers), the tools page, the camera and the relay.
3. Cloudflare builds (`node scripts/build_site.mjs`) and deploys (`npx wrangler deploy`) the production branch set in the Worker's **Settings → Build → Branch control**; other branches get preview URLs. See [HOSTING.md](HOSTING.md).

Before pushing, run what a contributor runs ([CONTRIBUTING.md](../CONTRIBUTING.md)):

```
cd pipeline && ../.venv/bin/python -m pytest tests -q && cd ..
node --test "web/tests/*.test.mjs"
node scripts/build_site.mjs && SMOKE_ROOT=dist node web/scripts/smoke_ui.mjs
```

The browser code and the Python pipeline must agree: a change to measurement, segmentation, the CSV or review decisions is made in both, and the fixtures regenerated with the `web/tests/dump_python_*.py` scripts.

## Releases

A release bumps `__version__` in `pipeline/mippr/__init__.py` and `APP_VERSION` in `web/src/version.js` (the tests check they match), moves the *Unreleased* entries in `CHANGELOG.md` under the new version, merges into `main` and tags the merge `vX.Y.Z` ([CONTRIBUTING.md](../CONTRIBUTING.md#releases)). Results record the version they were made with, so a paper can cite it. A model release also has a version of its own, recorded in every row (`model_version`).

## Routine jobs

| When | Job | How |
|---|---|---|
| Weekly, or when someone writes | Read the feedback form's Sheet and the GitHub issues | answer in the issue; turn real problems into issues |
| Before each retraining | Gather the folders people shared with the lab into a versioned snapshot | `training/gather_shared.py` (its docstring has the steps); keep each snapshot as a backup |
| Each retraining (manual, never continuous) | Build the dataset, train, evaluate, and let the gold set decide | [training/README.md](../training/README.md); a new model replaces the current one only if it passes `training/gate.py` on the gold test set, which is never trained on |
| When labelled sheet photos arrive | Check the app box by box, set the flag thresholds, fit the colour rules | `validation/sheet_check.py`, `validation/flag_thresholds.py`, `validation/fit_colors.py` ([validation/README.md](../validation/README.md)); the site's [Tools page](../web/tools.html) does the same check in the browser |
| After a dataset or app release | Publish it with a DOI | Zenodo (CC BY 4.0 for photos and labels, MIT for code) |
| Once or twice a year | Update the pinned OpenCV.js if needed | change the version and sha256 in `web/src/opencv.js`, run `node web/scripts/fetch_opencv.mjs`, and run all the tests: parity can shift by a grey level |
| Once a year | Check Cloudflare's and Google's free limits and policies still hold | [HOSTING.md](HOSTING.md) (relay limits), [STORAGE.md](STORAGE.md) |
| Whenever data flows change | Update the privacy page | `web/privacy.html`: change its date; the old versions stay in git |

### Reviewing contributed labels

Shared folders contain the reviewers' decisions, with each reviewer's name and role (expert or community). Before a snapshot is used for training, look at disagreements and at community-only labels: the site's **Tools → Compare two reviewers** gives Cohen's kappa and the list of disagreements; particles that experts agree on are candidates for the gold set.

## Where things are

The repository is organised by the project's ten parts (table in the [README](../README.md)). The ones a maintainer touches most:

- `web/`: the site. `src/config.js` holds the public settings (Google client ID, lab address, feedback form).
- `worker/index.js`: the Cloudflare Worker (static site plus the relay).
- `pipeline/`: the Python reference pipeline and the batch tool (`python -m mippr.cli batch`).
- `training/`, `validation/`: retraining and the checks against the lab's labels.
- `backgrounds/`: the printable sheets.
- `docs/`: decisions (`TECHNICAL_DECISIONS.md`), the CSV columns (`OUTPUT_CSV.md`; also the site's [Data guide](../web/data.html)), the plan (`PIPELINE.md`, kept in sync with the issues by `scripts/sync_plan.py`).
- `CLAUDE.md`: the project spec; its first part is a copy of `CLAUDE.md` in the team's Google Drive folder, which is the source for conceptual decisions.

## Handing over

When the maintainer changes:

- [ ] Give the new maintainer access to the project's Google account (or make them an owner of the Google Cloud project and an editor of the feedback form).
- [ ] GitHub: add them as a collaborator, or transfer the repository to a lab organisation. A transfer keeps issues and history, and GitHub redirects the old address; update the links in the site's footers, `docs/` and `CLAUDE.md`.
- [ ] Cloudflare: add them as a member of the account, or move the site to a lab account (create the Worker there from the repository per [HOSTING.md](HOSTING.md), then update the OAuth client's origins and the consent screen if the address changes).
- [ ] Hand over the latest dataset snapshot, the gold test set and the model in use, with their versions.
- [ ] Walk through this page and the open questions in `CLAUDE.md` together.
- [ ] Update the *accounts* table above.
