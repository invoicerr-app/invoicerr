// Cookieless audience measurement (self-hosted Umami). Without a website ID no script is added.
export function umamiScripts(websiteId) {
  const id = websiteId?.trim();
  if (!id) return [];
  return [
    {
      src: 'https://stats.invoicerr.app/script.js',
      defer: true,
      'data-website-id': id,
      'data-domains': 'docs.invoicerr.app',
      'data-do-not-track': 'true',
      'data-exclude-search': 'true',
      'data-exclude-hash': 'true',
    },
  ];
}
