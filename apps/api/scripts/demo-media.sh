#!/usr/bin/env bash
# Builds the demo videos, posters and photos the seed attaches to plans, contents and the library.
# Source photos live in apps/web/public/demo; output goes to apps/api/prisma/demo-media (committed, so the seed needs no ffmpeg).
# Replace the source photos with real ones of the shop and run again to refresh every demo file.
set -euo pipefail
cd "$(dirname "$0")/.."
SRC=../web/public/demo
OUT=prisma/demo-media
mkdir -p "$OUT"
rm -f "$OUT"/*

# video NAME SOURCE SECONDS "crop filter on a 4x upscaled frame" "zoom expr" "x expr" "y expr" [extra filter]
video() {
  local name=$1 src=$2 secs=$3 zoom=$4 x=$5 y=$6 extra=${7:-null}
  local frames=$((secs * 24))
  ffmpeg -hide_banner -loglevel error -y -loop 1 -i "$SRC/$src" -t "$secs" \
    -vf "scale=2160:-1:flags=lanczos,crop='min(iw,ih*9/16)':ih,zoompan=z='$zoom':x='$x':y='$y':d=$frames:s=540x960:fps=24,$extra,format=yuv420p" \
    -c:v libx264 -preset slow -crf 30 -movflags +faststart -an "$OUT/$name.mp4"
  ffmpeg -hide_banner -loglevel error -y -ss 0.5 -i "$OUT/$name.mp4" -frames:v 1 -q:v 5 "$OUT/$name.jpg"
}

# photo NAME SOURCE WIDTH HEIGHT "crop w:h:x:y on the source" [extra filter]
photo() {
  local name=$1 src=$2 w=$3 h=$4 crop=$5 extra=${6:-null}
  ffmpeg -hide_banner -loglevel error -y -i "$SRC/$src" -vf "crop=$crop,scale=$w:$h:flags=lanczos,$extra" -q:v 4 "$OUT/$name.jpg"
}

P=banh-cuon.webp; S=buoi-sang.webp; K=tu-bep-den-ban.webp
# Finished posts (9:16)
video mon-moi        $P 12 "min(zoom+0.0009,1.35)" "iw/2-(iw/zoom/2)" "ih/2-(ih/zoom/2)"
video hanh-phi       $P 15 "1.5" "(iw-iw/zoom)*on/360" "ih*0.18"  "eq=saturation=1.15:gamma=1.04"
video nuoc-cham      $P 8  "max(1.8-0.0035*on,1.1)" "iw*0.42" "ih*0.08"
video goc-quan       $S 12 "min(zoom+0.0007,1.25)" "iw/2-(iw/zoom/2)" "ih/2-(ih/zoom/2)" "eq=brightness=0.03:saturation=1.1"
video bep-sang       $K 9  "1.4" "(iw-iw/zoom)*(1-on/216)" "ih*0.2" "eq=gamma=1.06"
video rau-thom       $P 10 "min(zoom+0.0012,1.6)" "iw*0.08" "0"   "eq=saturation=1.2"
video don-mon        $K 11 "max(1.5-0.0018*on,1.05)" "iw/2-(iw/zoom/2)" "ih/2-(ih/zoom/2)"
video khach-ghe      $S 14 "1.3" "(iw-iw/zoom)*on/336" "ih*0.15" "hflip"
# Raw clips for the library (short, as sent by the shop)
video clip-dia-banh  $P 6  "min(zoom+0.002,1.4)" "iw*0.3" "ih*0.35"
video clip-nuoc-cham $P 5  "1.7" "iw*0.5" "(ih-ih/zoom)*on/120"
video clip-mat-tien  $S 7  "min(zoom+0.001,1.2)" "iw/2-(iw/zoom/2)" "ih/2-(ih/zoom/2)"
video clip-cuon-banh $K 6  "1.6" "(iw-iw/zoom)*on/144" "ih*0.25" "hflip"
# Photos (4:5 for feeds)
photo anh-dia-banh   $P 864 1080 "384:480:128:0"
photo anh-rau-thom   $P 864 1080 "192:240:60:60"   "eq=saturation=1.15"
photo anh-nuoc-cham  $P 864 1080 "176:220:336:110" "eq=saturation=1.1"
photo anh-mat-tien   $S 864 1080 "144:180:48:0"
photo anh-ban-ghe    $S 864 1080 "120:150:110:30"  "eq=brightness=0.04"
photo anh-cuon-nong  $K 864 1080 "144:180:40:0"    "eq=gamma=1.05"
photo anh-combo      $P 864 1080 "300:375:300:105" "eq=saturation=1.2:contrast=1.05"
ls -la "$OUT" | awk '{s+=$5} END {print s/1024 " KB total"}'
