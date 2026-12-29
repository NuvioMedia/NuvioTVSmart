#!/bin/sh
set -eu
cd "$(dirname "$0")"
mkdir -p dist/web/media
cp fixtures/captions.vtt dist/web/media/
cd dist/web/media
# Original test patterns, silent audio tracks.
ffmpeg -v error -y -f lavfi -i testsrc=size=640x360:rate=24 -f lavfi -i anullsrc=r=48000:cl=stereo -t 60 -c:v libx264 -pix_fmt yuv420p -g 48 -keyint_min 48 -sc_threshold 0 -crf 26 -c:a aac -movflags +faststart avc.mp4
ffmpeg -v error -y -i avc.mp4 -an -c:v libvpx-vp9 -threads 4 -speed 5 -g 48 -b:v 0 -crf 35 vp9.webm
ffmpeg -v error -y -i avc.mp4 -c:v libx265 -preset fast -x265-params log-level=error -g 48 -crf 28 -tag:v hvc1 -c:a copy -movflags +faststart hevc.mp4
ffmpeg -v error -y -i avc.mp4 -i captions.vtt -map 0:v -map 0:a -map 0:a -map 1:s -c copy -c:s srt -metadata:s:a:0 language=ita -metadata:s:a:1 language=eng -metadata:s:s:0 language=eng tracks.mkv
ffmpeg -v error -y -i avc.mp4 -c copy -hls_time 6 -hls_playlist_type vod -hls_segment_filename 'part%d.ts' stream.m3u8
ffmpeg -v error -y -i avc.mp4 -c copy -seg_duration 6 -use_template 1 -use_timeline 1 -f dash stream.mpd
i=0
for name in 'VP9' 'H.264' 'HEVC' 'HLS' 'DASH' 'MKV'; do
  color=$(echo '24508a 146454 8a4823 872f5a 353d59 4a3390' | cut -d' ' -f$((i+1)))
  cat > "$i.svg" <<END
<svg xmlns="http://www.w3.org/2000/svg" width="400" height="600" viewBox="0 0 400 600">
<rect width="400" height="600" fill="#$color"/>
<path stroke="#fff" opacity=".14" stroke-width="54" fill="none" d="M-20 240L200 60L420 240M-20 360L200 180L420 360"/>
<g fill="white" font-family="sans-serif"><text x="30" y="58" font-size="26">NUVIO / 0$((i+1))</text>
<text x="28" y="465" font-size="88" font-weight="bold">$name</text>
<text x="32" y="548" font-size="26">VIDAA LAB • 60 s</text></g></svg>
END
  i=$((i+1))
done
