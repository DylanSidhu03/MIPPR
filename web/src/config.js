// Site settings that are not secret (they are visible to every visitor). docs/STORAGE.md says how to get them.

/**
 * OAuth client ID of the project's Google Cloud project (a "Web application" client whose authorised JavaScript
 * origins are the site's addresses). Empty: Google sign-in is switched off and the site says so; measuring and
 * downloading work as before.
 */
export const GOOGLE_CLIENT_ID = "";

/**
 * The lab's Google account. "Share with the lab" gives it read access to a saved run's Drive folder, so the lab
 * can collect contributed photos and labels. Empty: the share button is hidden.
 */
export const LAB_SHARE_EMAIL = "";
