/**
 * Push endpoints come from the browser, and the worker POSTs to them, so only the browser
 * vendors' push services are accepted (SSRF, OWASP A10). Chrome/Edge (FCM, WNS), Firefox
 * (Mozilla autopush) and Safari (Apple).
 */
const HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^android\.googleapis\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /^[a-z0-9-]+\.push\.services\.mozilla\.com$/,
  /^[a-z0-9-]+\.notify\.windows\.com$/,
  /^web\.push\.apple\.com$/,
  /^[a-z0-9-]+\.push\.apple\.com$/,
];

export function isPushServiceUrl(endpoint: string): boolean {
  if (endpoint.length > 2000) return false;
  try {
    const u = new URL(endpoint);
    return (
      u.protocol === "https:" &&
      !u.username &&
      !u.password &&
      (u.port === "" || u.port === "443") &&
      HOSTS.some((h) => h.test(u.hostname))
    );
  } catch {
    return false;
  }
}
