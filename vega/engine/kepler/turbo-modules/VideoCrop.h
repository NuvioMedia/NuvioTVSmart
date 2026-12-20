#pragma once
#include <cmath>
#include <memory>
#include <string>
#include <vector>
extern "C" {
#include <libavcodec/bsf.h>
#include <libavutil/base64.h>
#include <libavutil/opt.h>
}

namespace NuvioEngineTurboModule {

// Change only the decoder configuration of a local MSE stream. The original
// file, its video packets and the hardware decoding path remain unchanged.
inline std::string croppedConfig(const std::string& codec, const std::string& data,
                                 int width, int height, int zoom) {
  if ((codec != "avc" && codec != "hevc") || (zoom != 115 && zoom != 133) ||
      width < 64 || height < 64 || width > 8192 || height > 8192 ||
      data.empty() || data.size() > 262144) return "";
  const bool avc = codec == "avc";
  const auto* filter = av_bsf_get_by_name(avc ? "h264_metadata" : "hevc_metadata");
  AVBSFContext* ctx = nullptr;
  if (!filter || av_bsf_alloc(filter, &ctx) < 0) return "";
  auto release = [](AVBSFContext* value) { av_bsf_free(&value); };
  std::unique_ptr<AVBSFContext, decltype(release)> owner(ctx,release);
  auto* params = ctx->par_in;
  params->codec_type = AVMEDIA_TYPE_VIDEO;
  params->codec_id = avc ? AV_CODEC_ID_H264 : AV_CODEC_ID_HEVC;
  params->width = width;
  params->height = height;
  params->extradata = static_cast<uint8_t*>(av_mallocz(data.size() + AV_INPUT_BUFFER_PADDING_SIZE));
  if (!params->extradata) return "";
  params->extradata_size = av_base64_decode(params->extradata, data.c_str(), data.size());
  if (params->extradata_size < 8 || params->extradata[0] != 1) return "";
  const auto margin = [zoom](int size) { return 2 * static_cast<int>(std::round(size * (1.0 - 100.0/zoom) / 4)); };
  const int left = margin(width);
  const int top = margin(height);
  const int block = avc ? 16 : 8;
  const int right = left + (block - width % block) % block;
  const int bottom = top + (block - height % block) % block;
  if (av_opt_set_int(ctx->priv_data, "crop_left",left,0) < 0 ||
      av_opt_set_int(ctx->priv_data, "crop_right",right,0) < 0 ||
      av_opt_set_int(ctx->priv_data, "crop_top",top,0) < 0 ||
      av_opt_set_int(ctx->priv_data, "crop_bottom",bottom,0) < 0 ||
      av_bsf_init(ctx) < 0) return "";
  auto* out = ctx->par_out;
  if (out->extradata_size <= 0) return "";
  std::vector<char> encoded(AV_BASE64_SIZE(out->extradata_size));
  if (!av_base64_encode(encoded.data(),encoded.size(),out->extradata,out->extradata_size)) return "";
  return std::to_string(width-2*left) + "," + std::to_string(height-2*top) + "," + encoded.data();
}
}
