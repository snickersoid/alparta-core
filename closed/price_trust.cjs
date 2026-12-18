// Closed module "price_trust": price filtering by tier/freshness/outliers is not included in the open build.
// This stand-in returns the data unchanged. See ./README.md
module.exports = { fixBulk: async (d) => d };
