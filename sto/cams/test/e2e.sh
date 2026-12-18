#!/bin/bash
# e2e: node test/server.js 3977 & ; bash test/e2e.sh
B=http://127.0.0.1:${1:-3977}; ok(){ echo "OK   $1"; }; bad(){ echo "FAIL $1"; FAILS=1; }
j(){ curl -s -m30 "$@"; }
cams=$(j $B/sto/api/cams/cameras); echo "$cams" | grep -q '"demo":true' && ok "демо-камеры созданы" || bad "demo"
r=$(j -XPOST -H 'content-type: application/json' -d '{"postId":1,"clientName":"Иван","workorderId":"WO-1","hours":2}' $B/sto/api/cams/links); URL=$(echo $r | sed 's/.*"url":"\([^"]*\)".*/\1/'); echo "ссылка: $URL"
[ -n "$URL" ] && ok "ссылка создана" || bad "link"
TOK=${URL##*/}
[ "$(j -o /dev/null -w %{http_code} $URL)" = 200 ] && ok "страница клиента 200" || bad "watch page"
[ "$(j -o /dev/null -w %{http_code} $B/sto/cams/watch/abcdefghijklmnopqrstuvwx)" = 404 ] && ok "левый токен 404" || bad "bad token"
M=$(j -m25 $B/sto/cams/hls/$TOK/1/index.m3u8); echo "$M" | grep -q EXTM3U && ok "m3u8 получен (ffmpeg стартовал по запросу)" || bad "m3u8: $M"
SEG=$(echo "$M" | grep -m1 '\.ts'); [ -n "$SEG" ] && [ "$(j -o /tmp/seg.ts -w %{size_download} $B/sto/cams/hls/$TOK/1/$SEG)" -gt 1000 ] && ok "сегмент $SEG скачан" || bad "segment"
[ "$(j -o /dev/null -w %{http_code} $B/sto/cams/hls/$TOK/2/index.m3u8)" = 404 ] && ok "чужая камера по токену 404 (камера 2 не в ссылке)" || bad "cam isolation"
[ "$(j -o /dev/null -w %{http_code} $B/sto/cams/hls/$TOK/1/..%2f..%2fetc%2fpasswd)" != 200 ] && ok "path traversal закрыт" || bad "traversal"
s=$(j -XPOST -H 'content-type: application/json' -d '{"reason":"тест"}' $B/sto/api/cams/cameras/1/snapshot); echo "$s" | grep -q '"ok":true' && ok "снимок сохранён" || bad "snap $s"
[ "$(j -o /tmp/s.jpg -w %{size_download} $B/sto/cams/snap/1)" -gt 1000 ] && ok "jpg отдаётся" || bad "snap file"
[ "$(j -b ten=2 -o /dev/null -w %{http_code} $B/sto/cams/snap/1)" = 404 ] && ok "чужой кабинет не видит снимок" || bad "tenant isolation snap"
r=$(j -b role=master -XPOST -H 'content-type: application/json' -d '{"name":"x","kind":"rtsp","url":"rtsp://1.2.3.4/x"}' $B/sto/api/cams/cameras); echo "$r" | grep -q 403 || echo "$r" | grep -q 'Только' && ok "мастер не добавляет камеры" || bad "role $r"
r=$(j -XPOST -H 'content-type: application/json' -d '{"name":"x","kind":"rtsp","url":"rtsp://127.0.0.1/x"}' $B/sto/api/cams/cameras); echo "$r" | grep -q 'запрещён' && ok "SSRF: loopback отклонён" || bad "ssrf $r"
r=$(j -XPOST -H 'content-type: application/json' -d '{"name":"Цех","kind":"push","postId":2}' $B/sto/api/cams/cameras); KEY=$(echo $r | sed 's/.*"pushKey":"\([^"]*\)".*/\1/'); [ -n "$KEY" ] && ok "push-камера создана" || bad "push $r"
[ "$(j $B/sto/cams/ingest/$KEY/want)" = '{"want":false}' ] && ok "агент: want=false пока никто не смотрит" || bad want
[ "$(j -o /dev/null -w %{http_code} $B/sto/cams/ingest/1.zzz/want)" = 404 ] && ok "ingest с чужим ключом 404" || bad ingest-key
printf '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:2\n#EXT-X-MEDIA-SEQUENCE:0\n#EXTINF:2.0,\ns0.ts\n' > /tmp/p.m3u8; head -c 5000 /dev/urandom > /tmp/p.ts
[ "$(j -XPUT --data-binary @/tmp/p.ts -o /dev/null -w %{http_code} $B/sto/cams/ingest/$KEY/s0.ts)" = 201 ] && ok "PUT сегмента 201" || bad put-ts
[ "$(j -XPUT --data-binary @/tmp/p.m3u8 -o /dev/null -w %{http_code} $B/sto/cams/ingest/$KEY/index.m3u8)" = 201 ] && ok "PUT плейлиста 201" || bad put-m3u8
r=$(j -XPOST -H 'content-type: application/json' -d '{"postId":2,"hours":1}' $B/sto/api/cams/links); T2=$(echo $r | sed 's/.*\/watch\/\([^"]*\)".*/\1/')
j -m3 -o /dev/null $B/sto/cams/hls/$T2/3/index.m3u8 & sleep 1; [ "$(j $B/sto/cams/ingest/$KEY/want)" = '{"want":true}' ] && ok "просмотр включает want=true" || bad want-true
wait
LID=$(j $B/sto/api/cams/links | sed 's/^{"ok":true,"links":\[{"id":\([0-9]*\).*/\1/'); j -XPOST $B/sto/api/cams/links/$LID/revoke >/dev/null
[ "$(j -o /dev/null -w %{http_code} $B/sto/cams/hls/$T2/3/index.m3u8)" = 404 ] && ok "отозванная ссылка 404" || bad revoke
for i in 1 2 3; do j -m20 -o /dev/null $B/sto/cams/hls/$TOK/1/index.m3u8; done
sleep 21; [ "$(j $B/sto/api/cams/cameras | sed "s/.*\"running\":\([0-9]*\).*/\1/")" = 0 ] && ok "простой без зрителей: ffmpeg остановлен сам" || bad idle-stop; [ "$(pgrep -fc "ffmpeg.*sto-cams")" = 0 ] && ok "процессов ffmpeg не осталось" || bad ffmpeg-left
[ -z "$FAILS" ] && echo "ВСЕ ПРОВЕРКИ ПРОЙДЕНЫ" || { echo "ЕСТЬ ОШИБКИ"; exit 1; }
