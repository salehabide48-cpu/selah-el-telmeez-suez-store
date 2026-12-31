/* Minimal service worker for the GitHub Pages installable storefront.
   It deliberately does not cache admin pages, customer data, API responses or authentication. */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", event => {
  event.waitUntil(self.clients.claim());
});