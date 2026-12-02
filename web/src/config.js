// Site settings that are not secret (they are visible to every visitor). docs/STORAGE.md says how to get them.

/**
 * OAuth client ID of the project's Google Cloud project (a "Web application" client whose authorised JavaScript
 * origins are the site's addresses). Empty: Google sign-in is switched off and the site says so; measuring and
 * downloading work as before.
 */
export const GOOGLE_CLIENT_ID = "11161665583-h69dereb12i95arg29mq4gk283qtdiuf.apps.googleusercontent.com";

/**
 * The lab's Google account. "Share with the lab" gives it read access to a saved run's Drive folder, so the lab
 * can collect contributed photos and labels. Empty: the share button is hidden.
 */
export const LAB_SHARE_EMAIL = "mippr.microplastics@gmail.com";

/**
 * The feedback box (main page, and the app page after results) sends each message to a Google Form the project
 * owns; answers collect in its Google Sheet. `action` is the form's address ending in /formResponse, and each field
 * is the form question's entry ID ("entry.123456789"), read from the form's pre-filled link (docs/FEEDBACK.md).
 * Empty `action`: the feedback box says it isn't set up yet.
 */
export const FEEDBACK_FORM = {
  action: "",
  fields: { type: "", message: "", email: "", page: "", version: "" },
};
