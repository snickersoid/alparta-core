#!/bin/bash
# Generating test voice messages (TTS -> ogg/opus as in Telegram). Usage: mkaudio.sh name "phrase"
cd "$(dirname "$0")"; n="$1"; q=$(python3 -c "import urllib.parse,sys;print(urllib.parse.quote(sys.argv[1]))" "$2")
curl -s -m 20 -A "Mozilla/5.0" -o "$n.mp3" "https://translate.google.com/translate_tts?ie=UTF8&tl=ru&client=tw-ob&q=$q" && ffmpeg -loglevel error -y -i "$n.mp3" -c:a libopus -b:a 24k "$n.ogg" && rm -f "$n.mp3"
