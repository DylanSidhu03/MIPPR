// The feedback box: suggestions, problems and questions, sent to the project's Google Form (config.js,
// docs/FEEDBACK.md). Works without signing in and without a server: the browser posts the form's fields straight
// to Google Forms. Google doesn't let the page read the reply (no-cors), so a message counts as sent unless the
// network fails.
import { FEEDBACK_FORM } from "./config.js";
import { APP_VERSION } from "./version.js";

export const feedbackAvailable = () => Boolean(FEEDBACK_FORM.action && FEEDBACK_FORM.fields.message);

/** The form body Google Forms expects: {entry.N: value} for each configured field. */
export function feedbackBody({ type, message, email, page }) {
  const f = FEEDBACK_FORM.fields;
  const body = new URLSearchParams();
  for (const [key, value] of [[f.type, type], [f.message, message], [f.email, email], [f.page, page], [f.version, APP_VERSION]]) {
    if (key) body.append(key, value ?? "");
  }
  return body;
}

export async function sendFeedback(fields) {
  await fetch(FEEDBACK_FORM.action, { method: "POST", mode: "no-cors", body: feedbackBody(fields) });
}

/** Wire every <form class="feedback"> on the page. */
export function setUpFeedback(doc = document) {
  for (const form of doc.querySelectorAll("form.feedback")) {
    const status = form.querySelector(".feedback-status");
    const send = form.querySelector("button[type=submit]");
    if (!feedbackAvailable()) {
      send.disabled = true;
      status.textContent = "The feedback form isn't set up on this site yet.";
      continue;
    }
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (form.elements.website.value) return; // a hidden field only bots fill in
      const message = form.elements.message.value.trim();
      if (!message) {
        status.textContent = "Please write a message first.";
        return;
      }
      send.disabled = true;
      status.textContent = "Sending…";
      try {
        await sendFeedback({ type: form.elements.type.value, message, email: form.elements.email.value.trim(),
          page: form.dataset.page || location.pathname });
        form.reset();
        status.textContent = "Thank you! Your message was sent to the MIPPR team.";
      } catch {
        status.textContent = "It couldn't be sent (no internet?). Please try again.";
      } finally {
        send.disabled = false;
      }
    });
  }
}
