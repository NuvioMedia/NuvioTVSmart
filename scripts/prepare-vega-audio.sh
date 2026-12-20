#!/usr/bin/env bash
# Minimal LGPL FFmpeg libraries for the native audio fallback.
set -euo pipefail
arch=${1:?target}
case "$arch" in
  armv7) cpu=arm; extra="-mcpu=cortex-a7 -mthumb -mfpu=neon-vfpv4 -D_FILE_OFFSET_BITS=64" ;;
  aarch64) cpu=aarch64; extra="" ;;
  *) exit 2 ;;
esac
out=$(cd "$(dirname "$0")/../vega/engine" && pwd)/native/$arch/audio
version=7.1.3
digest=f0bf043299db9e3caacb435a712fc541fbb07df613c4b893e8b77e67baf3adbe
[[ "$(cat "$out/version" 2>/dev/null || true)" != "$digest-meter-zoom1" ]] || exit 0
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cd "$work"
curl -fsSL "https://ffmpeg.org/releases/ffmpeg-$version.tar.xz" -o source.tar.xz
echo "$digest  source.tar.xz" | shasum -a 256 -c -
tar xf source.tar.xz
cd "ffmpeg-$version"
sysroot=$(vega native sysroot "$arch" | tail -1)
toolchain=$(vega native toolchain "$arch" | tail -1)
triple=$(vega native target-triple "$arch" | tail -1)
resource=$(echo "$toolchain"/$arch/lib/clang/*)
flags="--target=$triple --sysroot=$sysroot -resource-dir=$resource -fPIC -ffunction-sections -fdata-sections -Qunused-arguments $extra"
./configure --prefix="$out" --target-os=linux --arch="$cpu" --enable-cross-compile \
  --cc="$toolchain/bin/clang" --ar="$toolchain/bin/llvm-ar" --ranlib="$toolchain/bin/llvm-ranlib" \
  --nm="$toolchain/bin/llvm-nm" --extra-cflags="$flags" --extra-ldflags="$flags" \
  --disable-everything --disable-autodetect --disable-programs --disable-doc --disable-debug \
  --disable-avformat --disable-avfilter --disable-avdevice --disable-swscale --disable-network \
  --enable-pic --enable-swresample --enable-decoder=dca,truehd,flac,ac3,eac3,aac,mp3,opus,vorbis --enable-bsf=h264_metadata,hevc_metadata --enable-encoder=aac || { tail -30 ffbuild/config.log; exit 1; }
make -s -j5 install-libs install-headers
echo "$digest-meter-zoom1" > "$out/version"
