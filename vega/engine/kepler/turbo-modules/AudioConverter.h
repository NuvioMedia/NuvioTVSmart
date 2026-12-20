#pragma once
#include <cmath>
#include <string>
#include <vector>
extern "C" {
#include <libavcodec/avcodec.h>
#include <libavutil/audio_fifo.h>
#include <libavutil/base64.h>
#include <libswresample/swresample.h>
}

namespace NuvioEngineTurboModule {

// One converter per playback pump. MSE gets AAC-LC at 48 kHz even
// when the input is lossless multichannel audio at another sample rate.
class AudioConverter {
  AVCodecContext *decoder = nullptr, *encoder = nullptr;
  AVFrame *input = av_frame_alloc(), *output = av_frame_alloc();
  AVPacket *packet = av_packet_alloc();
  SwrContext* resampler = nullptr;
  AVAudioFifo* fifo = nullptr;
  int64_t samples = 0;
  bool priming = true;
  int channels = 2;
  bool meter = false;
  double power = 0;
  int measured = 0;
  int inputRate = 0;
  int inputFormat = -1;
  AVChannelLayout inputLayout{};

  bool encode(AVFrame* frame, std::string& result) {
    if (avcodec_send_frame(encoder, frame) < 0) return false;
    int status;
    while ((status = avcodec_receive_packet(encoder, packet)) == 0) {
      if (!priming) {
        std::vector<char> text(AV_BASE64_SIZE(packet->size));
        if (!av_base64_encode(text.data(), text.size(), packet->data, packet->size)) return false;
        if (!result.empty()) result += ',';
        result += text.data();
      }
      priming = false;
      av_packet_unref(packet);
    }
    return status == AVERROR(EAGAIN) || status == AVERROR_EOF;
  }

  bool convert(AVFrame* frame, std::string& result) {
    if (!resampler) {
      if (!frame) return true;
      if (frame->sample_rate <= 0 || !frame->ch_layout.nb_channels) return false;
      inputRate = frame->sample_rate;
      inputFormat = frame->format;
      if (av_channel_layout_copy(&inputLayout, &frame->ch_layout) < 0) return false;
      if (swr_alloc_set_opts2(&resampler, &encoder->ch_layout, encoder->sample_fmt, 48000,
                              &frame->ch_layout, static_cast<AVSampleFormat>(frame->format),
                              frame->sample_rate, 0, nullptr) < 0 || swr_init(resampler) < 0) return false;
    } else if (frame && (frame->format != inputFormat || frame->sample_rate != inputRate ||
                        av_channel_layout_compare(&inputLayout, &frame->ch_layout) != 0)) {
      return false;
    }
    const int count = frame ? frame->nb_samples : 0;
    const int capacity = swr_get_out_samples(resampler, count);
    if (capacity < 0 || capacity > 1048576) return false;
    if (!capacity) return true;
    std::vector<float> pcm(channels * capacity);
    uint8_t* planes[6] = {};
    for (int c = 0; c < channels; ++c)
      planes[c] = reinterpret_cast<uint8_t*>(pcm.data() + c * capacity);
    const int n = swr_convert(resampler, planes, capacity,
                              frame ? const_cast<const uint8_t**>(frame->extended_data) : nullptr, count);
    if (n < 0) return false;
    if (meter) {
      // Only a level leaves the decoder. Never send or store decoded samples.
      for (int c = 0; c < channels; ++c) {
        const auto* data = pcm.data() + c * capacity;
        for (int i = 0; i < n; ++i) power += data[i] * data[i];
      }
      measured += n;
      if (measured >= 2400) {
        result = std::to_string(std::sqrt(power / (measured * channels)));
        measured = 0;
        power = 0;
      }
      return true;
    }
    if ((n && av_audio_fifo_write(fifo, reinterpret_cast<void**>(planes), n) != n)) return false;
    while (av_audio_fifo_size(fifo) >= 1024 || (!frame && av_audio_fifo_size(fifo))) {
      if (av_frame_make_writable(output) < 0) return false;
      const int read = av_audio_fifo_read(fifo, reinterpret_cast<void**>(output->data), 1024);
      if (read <= 0) return false;
      if (read < 1024) av_samples_set_silence(output->data, read, 1024 - read, channels, AV_SAMPLE_FMT_FLTP);
      output->pts = samples;
      samples += 1024;
      if (!encode(output, result)) return false;
    }
    return true;
  }

 public:
  ~AudioConverter() {
    avcodec_free_context(&decoder);
    avcodec_free_context(&encoder);
    av_frame_free(&input);
    av_frame_free(&output);
    av_packet_free(&packet);
    if (fifo) av_audio_fifo_free(fifo);
    av_channel_layout_uninit(&inputLayout);
    swr_free(&resampler);
  }

  bool open(const std::string& codec, const std::string& config, int outputChannels = 2, bool levelsOnly = false) {
    if (outputChannels != 2 && outputChannels != 6) return false;
    channels = outputChannels;
    meter = levelsOnly;
    fifo = av_audio_fifo_alloc(AV_SAMPLE_FMT_FLTP, channels, 1024);
    const auto* dec = avcodec_find_decoder_by_name(codec == "dts" ? "dca" : codec.c_str());
    const auto* enc = avcodec_find_encoder(AV_CODEC_ID_AAC);
    if (!dec || !enc || !input || !output || !packet || !fifo) return false;
    decoder = avcodec_alloc_context3(dec);
    encoder = avcodec_alloc_context3(enc);
    if (!decoder || !encoder || config.size() > 1048576) return false;
    if (!config.empty()) {
      decoder->extradata = static_cast<uint8_t*>(av_mallocz(config.size() + AV_INPUT_BUFFER_PADDING_SIZE));
      if (!decoder->extradata) return false;
      decoder->extradata_size = av_base64_decode(decoder->extradata, config.c_str(), config.size());
      if (decoder->extradata_size < 0) return false;
    }
    encoder->sample_fmt = AV_SAMPLE_FMT_FLTP;
    encoder->sample_rate = 48000;
    encoder->bit_rate = channels == 6 ? 384000 : 192000;
    encoder->time_base = AVRational{1, 48000};
    av_channel_layout_default(&encoder->ch_layout, channels);
    if (avcodec_open2(decoder, dec, nullptr) < 0) return false;
    if (meter) return true;
    if (avcodec_open2(encoder, enc, nullptr) < 0) return false;
    output->format = encoder->sample_fmt;
    output->sample_rate = 48000;
    output->nb_samples = 1024;
    av_channel_layout_default(&output->ch_layout, channels);
    return av_frame_get_buffer(output, 0) == 0;
  }

  std::string push(const std::string& data) {
    if (!data.empty()) {
      if (data.size() > 4194304 || av_new_packet(packet, data.size()) < 0) return "!";
      const int size = av_base64_decode(packet->data, data.c_str(), data.size());
      if (size <= 0) return "!";
      av_shrink_packet(packet, size);
    }
    const int sent = avcodec_send_packet(decoder, data.empty() ? nullptr : packet);
    av_packet_unref(packet);
    if (sent < 0) return "!";
    std::string result;
    int status;
    while ((status = avcodec_receive_frame(decoder, input)) == 0) {
      if (!convert(input, result)) return "!";
      av_frame_unref(input);
    }
    if (status != AVERROR(EAGAIN) && status != AVERROR_EOF) return "!";
    if (!meter && data.empty() && (!convert(nullptr, result) || !encode(nullptr, result))) return "!";
    return result;
  }
};
}
