# Feedback from the website

The main page has a **Send us feedback** box, and the app page asks **How did it go?** after the results. Both send the message to a **Google Form** the project owns, and every answer lands in that form's **Google Sheet**. Visitors need no account. Decided December 1, 2026 (user): a Google Form, on the main page and on the app page after results.

Each message records:

| Question | Filled in by |
|---|---|
| Type | the visitor: Suggestion or idea / Something didn't work / A result looks wrong / Question / Other |
| Message | the visitor (up to 3,000 characters) |
| Email | the visitor, optional, only if they want a reply |
| Page | the site: `home` or `app` |
| App version | the site, e.g. `0.1.0` |

The site has no server: the browser posts the answers straight to Google Forms (`web/src/feedback.js`). Google doesn't let the page read its reply, so a message counts as sent unless the network fails. A hidden field that only bots fill in is dropped without sending. Until the form is set up, the boxes say "The feedback form isn't set up on this site yet".

## One-time setup (project owner, about 5 minutes)

1. Go to **forms.google.com** with the account that should receive feedback and create a blank form, e.g. "MIPPR feedback".
2. Add five questions, in this order, all **Short answer** except Message (**Paragraph**). Only Message should be **Required**:
   1. Type
   2. Message
   3. Email
   4. Page
   5. App version
3. **Settings → Responses:** turn **off** "Collect email addresses" and anything that needs a sign-in ("Restrict to users in…", "Limit to 1 response"). Otherwise visitors would have to sign in to Google.
4. **Responses → Link to Sheets** to collect the answers in a Google Sheet. You can also turn on email notifications for new responses.
5. Find the form's IDs: **⋮ → Get pre-filled link**, type `x` in every question, press **Get link** and copy it. It looks like
   `https://docs.google.com/forms/d/e/1FAIpQL…/viewform?usp=pp_url&entry.111=x&entry.222=x&entry.333=x&entry.444=x&entry.555=x`
6. Put them in `web/src/config.js`. `action` is the same address with `viewform` replaced by `formResponse` and everything after `?` removed:

   ```js
   export const FEEDBACK_FORM = {
     action: "https://docs.google.com/forms/d/e/1FAIpQL…/formResponse",
     fields: { type: "entry.111", message: "entry.222", email: "entry.333", page: "entry.444", version: "entry.555" },
   };
   ```

   None of this is secret; it's the same address anyone sees when opening the form. Push, and the site redeploys.

Or send the pre-filled link to whoever maintains the site and they can fill it in.
