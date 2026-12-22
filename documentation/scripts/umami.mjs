// Cookieless audience measurement (self-hosted Umami). Without both the tracker URL and a
// website ID no script is added.
export function umamiScripts(url, websiteId) {
  const src = url?.trim();
  const id = websiteId?.trim();
  if (!src || !id) return [];
  return [
    {
      src,
      defer: true,
      'data-website-id': id,
      'data-domains': 'docs.invoicerr.app',
      'data-do-not-track': 'true',
      'data-exclude-search': 'true',
      'data-exclude-hash': 'true',
    },
  ];
}
