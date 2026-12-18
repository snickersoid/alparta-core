#!/bin/bash
# Daily SEO catalog pipeline for the /zapchasti section.
# Cron early morning (off-peak for the LLM provider), before the "where to buy" job. Log: logs_seo_daily.log
# Steps: candidates -> build N cards (pending) -> photos without watermarks -> rewrite non-unique texts -> sections -> IndexNow and log.
cd "${APP_DIR:-$(dirname "$0")}" || exit 1
exec 9>/tmp/seo_daily.lock; flock -n 9 || { echo "already running"; exit 0; }
N=${1:-50}
START=$(date -u +%Y-%m-%dT%H:%M:%S)
echo "=== $(date '+%F %T') start, batch $N"
timeout 5h node seo_build.js data/seo_cand_daily.csv "$N" 15 pending
timeout 90m node seo_photos.js
timeout 60m node seo_build.js --uniq 30
timeout 3h node seo_hubs_build.js 60 20
timeout 60m node seo_en.js 100
timeout 20m node seo_finish.js "$START"
# warm up the English version (the page translation is cached on disk)
curl -s http://127.0.0.1:3255/sitemap-hubs.xml http://127.0.0.1:3255/sitemap-parts.xml | grep -o "https://alparta.ru[^<]*" | sed "s#https://alparta.ru#http://127.0.0.1:3255#" | while read u; do curl -s -o /dev/null -b al_lang=en "$u"; done
echo "=== $(date '+%F %T') done"
