# Possible features for later (questions for the advisor)

Ideas offered on December 1, 2026 and not chosen for now. Each needs a yes or no from the advisor, or more information, before it is built.

| Feature | What it would do | Question for the advisor |
|---|---|---|
| **Import lab labels** | Load a CSV of the lab's own colour and shape label for each box, and highlight where the app disagrees, so a reviewer checks those first | Will the lab keep labelling by hand alongside the app? If so, in what format: the advisor's label sheet (`validation/templates/advisor_labels.csv`) or the ParticleCount spreadsheets? |
| **Printer and paper fields, and a printer comparison** | Record the printer and paper with each photo, and a tool that compares the same particles photographed on sheets from different printers | Can the lab print the same sheet on 3 to 5 different printers (laser, inkjet, office, home) for a one-off test? |
| **Works offline** | Install the site like an app, so it works in the field or the lab without internet after the first visit | Is the app used where there's no internet (field sites, boats, basements)? |
| **Spanish version** | The whole site in Spanish as well as English, with a language switch | Which community groups will use it, and in what languages? Who can check a translation? |
| **Accessibility pass** | Test the site with a screen reader and keyboard only, fix what fails, and add an automated accessibility check | Does the university or a funder require a standard (e.g. WCAG 2.1 AA)? |
| **Custom domain** | Put the site on a lab or university address instead of `mippr.dgsidhu.workers.dev` | Can the institute provide a domain or subdomain (e.g. `mippr.<institute domain>`), and who would own its DNS? |

Earlier ideas still open are in [PIPELINE.md](PIPELINE.md) and the open questions in [TECHNICAL_DECISIONS.md](TECHNICAL_DECISIONS.md).
