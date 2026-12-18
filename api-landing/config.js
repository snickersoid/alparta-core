/* Config of the ALPARTA Data API landing page. Change values without touching the markup.
   To move the EN version to a separate domain: put this folder on the new domain and change enHost/ruHost. */
window.ALPARTA_API_LANDING = {
  // visitor country detection (web server GeoIP module): response {"c":"RU"}
  geoUrl: "/api/geo",
  // where the buttons lead
  keyUrl: "https://api.alparta.ru/cabinet",   // API cabinet: key, balance, VIN packs
  docsUrl: "https://api.alparta.ru/docs",     // REST documentation
  mcpDocsUrl: "https://mcp.alparta.ru/docs",  // MCP documentation
  contactUrl: "mailto:api@alparta.ru?subject=ALPARTA%20API%20Enterprise",
  // separate domains per language version (if set, the language switch leads there; empty = single page)
  ruHost: "",   // for example "https://alparta.ru/api/"
  enHost: "",   // for example "https://alparta.dev/"
  // payments abroad: disabled for now, EN shows $ as "coming soon"
  enPayments: false
};
