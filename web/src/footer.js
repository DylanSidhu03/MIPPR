// Fills the footer's version on every page (index.html, help.html).
import { APP_VERSION } from "./version.js";

for (const el of document.querySelectorAll("[data-app-version]")) el.textContent = APP_VERSION;
