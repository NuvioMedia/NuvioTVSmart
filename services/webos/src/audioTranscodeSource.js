var media = require("./bitmapSubtitles").matroska;
var mkv = require("./audioTranscodeMatroska");
var withRetry = require("./audioTranscodeUnits").withRetry;
var createSourceRequest = require("./audioTranscodeUnits").createSourceRequest;
// Codecs the webOS app pipeline cannot play natively. A refused MKV is served
// with these tracks hidden, converting one when no playable track remains (#2085).
var INCOMPATIBLE_AUDIO = ["A_DTS", "A_TRUEHD", "A_FLAC", "A_OPUS"];
var CONVERTIBLE_AUDIO = ["A_DTS", "A_TRUEHD", "A_FLAC"];
// AC3 bitrates (kb/s) at 48 kHz: a 32 ms frame takes 4 bytes per kb/s.
var AC3_RATES = [640, 576, 512, 448, 384, 320, 256, 224, 192];
// Each AC3 frame is written in place of one source block, so the frame must
// fit the smallest block of the track: DTS core blocks (about 1 kB at
// 768 kb/s, 2 kB at 1509 kb/s) are smaller than a 640 kb/s AC3 frame.
// Laced blocks also have to hold as much audio as they replace, see holdsLaces.
function ac3RateFor(blockBytes, laced) {
  function slotBytes(rate) {
    return rate * 4 + 5 + mkv.size(rate * 4 + 4).length;
  }
  var rates = AC3_RATES.filter(function (rate) {
    return blockBytes - 2 >= slotBytes(rate);
  });
  return (
    (laced &&
      rates.find(function (rate) {
        return holdsLaces(laced, slotBytes(rate));
      })) ||
    rates[0]
  );
}
// Only whole AC3 frames (1536 samples) fit in a block. Muxers end a Cluster with
// a shorter lace, whose rounding can lose a frame: a full block must make up for
// it, whatever the length of that last one (#2673).
function holdsLaces(laced, slotBytes) {
  function capacity(frames) {
    return Math.max(0, Math.floor(((laced.bytes * frames) / laced.frames - 2) / slotBytes));
  }
  for (var tail = 0; tail < laced.frames; tail++) {
    var needed = Math.ceil(((laced.frames + tail) * laced.samples) / 1536);
    if (capacity(laced.frames) + capacity(tail) < needed) return false;
  }
  return true;
}
// DTS-HD blocks add a lossless part that nearly vanishes in quiet passages, and
// only the core, stored in every frame, keeps its size: count nothing else (#2562).
function dtsExtensionBytes(b, block) {
  return mkv.packets(b, block).frames.reduce(function (total, frame) {
    if (!mkv.hasDtsCore(frame)) return total;
    var core = (((frame[5] & 3) << 12) | (frame[6] << 4) | (frame[7] >> 4)) + 1;
    return total + Math.max(0, frame.length - core);
  }, 0);
}
// The smallest block of the first Cluster and, if it laces frames, its longest lace.
function measureBlocks(b, start, trackNumber) {
  var cluster = media.readElement(b, start, b.length, true),
    smallest = 0,
    laced = null;
  if (!cluster || cluster.id !== 0x1f43b675) return { smallest: 0, laced: null };
  for (var p = cluster.dataStart; p < Math.min(cluster.dataEnd, b.length);) {
    var e = media.readElement(b, p, b.length, true);
    if (!e || e.truncated) break;
    if (e.id === 0xa3 && b[e.dataStart] === (0x80 | trackNumber)) {
      var frames = mkv.packets(b, e).frames;
      var core = frames.find(mkv.hasDtsCore);
      if (!core) {
        p = e.declaredDataEnd;
        continue;
      }
      var bytes = e.declaredDataEnd - e.start - dtsExtensionBytes(b, e);
      if (!smallest || bytes < smallest) smallest = bytes;
      if (
        frames.length > 1 &&
        (!laced ||
          frames.length > laced.frames ||
          (frames.length === laced.frames && bytes < laced.bytes))
      )
        laced = { bytes: bytes, frames: frames.length, samples: mkv.dtsSamples(core) };
    }
    p = e.declaredDataEnd;
  }
  return { smallest: smallest, laced: laced };
}
function unsigned(b, e) {
  if (!e) return null;
  var n = 0;
  for (var p = e.dataStart; p < e.dataEnd; p++) n = n * 256 + b[p];
  return n;
}
function discardElement(header, e) {
  mkv.voidPad(e.declaredDataEnd - e.start).copy(header, e.start);
}
// Replace an unsupported TrackEntry with a Void element of the same size:
// offsets stay valid, the Tracks element keeps only valid entries, and
// demuxers ignore blocks whose track number is no longer declared.
function hideIncompatible(header, entries, keepNumber) {
  entries
    .filter(function (e) {
      return e.id === 0xae;
    })
    .forEach(function (entry) {
      var fields = mkv.children(header, entry.dataStart, entry.dataEnd),
        codec = fields.find(function (e) {
          return e.id === 0x86;
        });
      var codecId = codec
        ? header.toString("latin1", codec.dataStart, codec.dataEnd).replace(/\0+$/, "")
        : "";
      var number = unsigned(
        header,
        fields.find(function (e) {
          return e.id === 0xd7;
        })
      );
      if (number === keepNumber || INCOMPATIBLE_AUDIO.indexOf(codecId) < 0) return;
      mkv.voidPad(entry.declaredDataEnd - entry.start).copy(header, entry.start);
    });
}
async function prepareCompatible(url, context) {
  if (!/^https?:\/\//i.test(String(url || ""))) throw Error("source-url");
  var head = await media.requestRange(url, 0, 2 * 1024 * 1024 - 1, 2 * 1024 * 1024, 0, context);
  if (!head.totalSize) throw Error("source-size");
  var meta = media.parseHeader(head.buffer, head.totalSize);
  var audios = meta.tracks.filter(function (t) {
    return t.type === 2;
  });
  var hidden = audios.filter(function (t) {
    return INCOMPATIBLE_AUDIO.indexOf(t.codecId) >= 0;
  });
  if (!hidden.length) throw Error("compatible-audio");
  if (hidden.length === audios.length) {
    // No track plays as is: convert the first convertible one instead.
    var convertibleTrack = audios.find(function (t) {
      return CONVERTIBLE_AUDIO.indexOf(t.codecId) >= 0;
    });
    // Opus only: nothing this TV can play or the service can convert.
    if (!convertibleTrack) return { convert: { unsupportedAudio: true } };
    return {
      convert: {
        trackNumber: convertibleTrack.number,
        trackIndex: audios.indexOf(convertibleTrack)
      }
    };
  }
  var b = head.buffer,
    eb = media.readElement(b, 0, b.length, false),
    segment = media.readElement(b, eb.declaredDataEnd, b.length, true),
    crcs = [],
    tracks = null;
  for (var p = segment.dataStart; p < b.length && !tracks;) {
    var e = media.readElement(b, p, b.length, true);
    if (!e || e.truncated) break;
    if (e.id === 0x1654ae6b) tracks = e;
    else if (e.id === 0xbf) crcs.push(e);
    p = e.declaredDataEnd;
  }
  if (!tracks) throw Error("tracks");
  var header = Buffer.from(b.subarray(0, tracks.declaredDataEnd));
  var entries = mkv.children(header, tracks.dataStart, tracks.dataEnd);
  // A CRC-32 over the patched elements would no longer match.
  crcs
    .concat(
      entries.filter(function (e) {
        return e.id === 0xbf;
      })
    )
    .forEach(function (e) {
      discardElement(header, e);
    });
  hideIncompatible(header, entries, 0);
  return { header: header, meta: meta, trackIndex: -1 };
}
// The start of the file and its Cues: all a session needs before converting.
async function openSource(url, context) {
  if (!/^https?:\/\//i.test(String(url || ""))) throw Error("source-url");
  var request = createSourceRequest(url, media.requestRange);
  function range(s, e, max) {
    return withRetry(context, function () {
      return request(s, e, max, context);
    });
  }
  var head = await range(0, 2 * 1024 * 1024 - 1, 2 * 1024 * 1024);
  if (!head.totalSize) throw Error("source-size");
  var meta = media.parseHeader(head.buffer, head.totalSize);
  var cueProbe = await range(
    meta.cuesOffset,
    Math.min(meta.totalSize - 1, meta.cuesOffset + 65535),
    65536
  );
  var cueHeader = media.readElement(cueProbe.buffer, 0, cueProbe.buffer.length, true);
  if (
    !cueHeader ||
    cueHeader.id !== 0x1c53bb6b ||
    !cueHeader.totalSize ||
    cueHeader.totalSize > 8 * 1024 * 1024
  )
    throw Error("cue-size");
  var cueBuffer =
    cueProbe.buffer.length >= cueHeader.totalSize
      ? cueProbe.buffer
      : (await range(meta.cuesOffset, meta.cuesOffset + cueHeader.totalSize - 1, 8 * 1024 * 1024))
          .buffer;
  return { head: head, meta: meta, cueBytes: cueBuffer, request: request };
}
function videoCues(meta, cueBytes) {
  var video = meta.tracks.find(function (t) {
    return t.type === 1;
  });
  if (!video) throw Error("video-track");
  return media
    .parseCues(cueBytes, meta.timecodeScaleNs)
    .filter(function (c) {
      return c.track === video.number;
    })
    .filter(function (c, i, a) {
      return i === 0 || c.clusterPosition !== a[i - 1].clusterPosition;
    })
    .map(function (c) {
      return { timeMs: c.timeMs, start: meta.segmentDataStart + c.clusterPosition };
    });
}
// The cue a player that opens at this time reads first.
function cueAt(cues, timeMs) {
  return cues.reduce(function (found, cue) {
    return cue.timeMs <= timeMs ? cue : found;
  }, cues[0]);
}
async function prepare(url, trackNumber, trackIndex, context, hideOthers, opened) {
  var opening = (await opened) || (await openSource(url, context));
  var head = opening.head,
    meta = opening.meta;
  if (meta.timecodeScaleNs !== 1000000) throw Error("time-scale");
  var audios = meta.tracks.filter(function (t) {
    return t.type === 2;
  });
  var selected =
    trackNumber > 0
      ? audios.find(function (t) {
          return t.number === trackNumber;
        })
      : audios[trackIndex];
  if (
    !selected ||
    ["A_DTS", "A_TRUEHD", "A_FLAC"].indexOf(selected.codecId) < 0 ||
    selected.number > 126 ||
    selected.number < 1 ||
    selected.compression.type !== "none"
  )
    throw Error("track-format");
  var cues = videoCues(meta, opening.cueBytes);
  if (!cues.length || cues[0].timeMs > 100 || cues[0].start > head.buffer.length)
    throw Error("first-cue");
  for (var i = 1; i < cues.length; i++)
    if (cues[i].start <= cues[i - 1].start) throw Error("cue-order");
  var header = Buffer.from(head.buffer.subarray(0, cues[0].start));
  var eb = media.readElement(header, 0, header.length, false),
    segment = media.readElement(header, eb.declaredDataEnd, header.length, true);
  var parents = mkv.children(header, segment.dataStart, header.length),
    tracks = parents.find(function (e) {
      return e.id === 0x1654ae6b;
    });
  if (!tracks) throw Error("tracks");
  function discard(e) {
    mkv.voidPad(e.declaredDataEnd - e.start).copy(header, e.start);
  }
  parents
    .filter(function (e) {
      return e.id === 0xbf;
    })
    .forEach(discard);
  var entries = mkv.children(header, tracks.dataStart, tracks.dataEnd);
  entries
    .filter(function (e) {
      return e.id === 0xbf;
    })
    .forEach(discard);
  var flac = selected.codecId === "A_FLAC";
  var found = false,
    downmix = false,
    channelCount = 0,
    sampleRate = 48000,
    codecPrivate = null;
  entries
    .filter(function (e) {
      return e.id === 0xae;
    })
    .forEach(function (entry) {
      var fields = mkv.children(header, entry.dataStart, entry.dataEnd);
      if (
        unsigned(
          header,
          fields.find(function (e) {
            return e.id === 0xd7;
          })
        ) !== selected.number
      )
        return;
      if (
        fields.some(function (e) {
          return e.id === 0x6d80;
        })
      )
        throw Error("encoded-track");
      var codec = fields.find(function (e) {
          return e.id === 0x86;
        }),
        audio = fields.find(function (e) {
          return e.id === 0xe1;
        });
      var codecLength = selected.codecId === "A_TRUEHD" ? 8 : flac ? 6 : 5;
      if (!codec || codec.dataEnd - codec.dataStart !== codecLength || !audio)
        throw Error("track-header");
      var audioFields = mkv.children(header, audio.dataStart, audio.dataEnd),
        sample = audioFields.find(function (e) {
          return e.id === 0xb5;
        }),
        channels = unsigned(
          header,
          audioFields.find(function (e) {
            return e.id === 0x9f;
          })
        );
      var rate =
        sample &&
        (sample.dataEnd - sample.dataStart === 4
          ? header.readFloatBE(sample.dataStart)
          : sample.dataEnd - sample.dataStart === 8
            ? header.readDoubleBE(sample.dataStart)
            : 0);
      // The AC3 encoder resamples FLAC; DTS and TrueHD are converted at their rate.
      if (
        (flac ? [44100, 48000, 88200, 96000].indexOf(rate) < 0 : rate !== 48000) ||
        !channels ||
        channels > (flac ? 6 : 8)
      )
        throw Error("audio-layout");
      channelCount = channels;
      sampleRate = rate;
      if (rate !== 48000) {
        if (sample.dataEnd - sample.dataStart === 4) header.writeFloatBE(48000, sample.dataStart);
        else header.writeDoubleBE(48000, sample.dataStart);
      }
      if (flac) {
        var setup = fields.find(function (e) {
          return e.id === 0x63a2;
        });
        // The raw FLAC stream the decoder reads starts with this "fLaC" header.
        if (!setup || header.toString("latin1", setup.dataStart, setup.dataStart + 4) !== "fLaC")
          throw Error("flac-setup");
        codecPrivate = Buffer.from(header.subarray(setup.dataStart, setup.dataEnd));
      }
      downmix = channels > 6;
      if (downmix) {
        var channelField = audioFields.find(function (e) {
          return e.id === 0x9f;
        });
        header.fill(0, channelField.dataStart, channelField.dataEnd);
        header[channelField.dataEnd - 1] = 6;
      }
      if (codecLength === 6) {
        // One spare byte cannot hold a Void element: widen the size field instead.
        var width = codec.dataStart - codec.start - 1;
        mkv.size(5, width + 1).copy(header, codec.start + 1);
        header.write("A_AC3", codec.start + 2 + width);
      } else header.write("A_AC3", codec.dataStart);
      if (codecLength > 6) {
        mkv.size(5, codec.dataStart - codec.start - 1).copy(header, codec.start + 1);
        mkv.voidPad(codecLength - 5).copy(header, codec.dataStart + 5);
      }
      fields
        .filter(function (e) {
          return [0x63a2, 0xbf, 0x23e383].indexOf(e.id) >= 0;
        })
        .forEach(discard);
      audioFields
        .filter(function (e) {
          return e.id === 0x6264 || e.id === 0x78b5 || e.id === 0xbf;
        })
        .forEach(discard);
      found = true;
    });
  if (!found) throw Error("track-header");
  if (hideOthers) hideIncompatible(header, entries, selected.number);
  var bitrate = 640;
  if (flac) bitrate = channelCount > 2 ? 448 : 256;
  else if (selected.codecId === "A_DTS") {
    var blocks = measureBlocks(head.buffer, cues[0].start, selected.number);
    bitrate = blocks.smallest ? ac3RateFor(blocks.smallest, blocks.laced) : 640;
    if (!bitrate) throw Error("slot-capacity");
  }
  // webOS leaves the tracks it cannot decode out of its list.
  var listed = audios.filter(function (t) {
    var omitted = hideOthers ? INCOMPATIBLE_AUDIO : ["A_DTS", "A_TRUEHD"];
    return t === selected || omitted.indexOf(t.codecId) < 0;
  });
  return {
    header: header,
    cues: cues,
    meta: meta,
    trackNumber: selected.number,
    trackIndex: audios.indexOf(selected),
    listedIndex: listed.indexOf(selected),
    listedCount: listed.length,
    spareTracks: audios
      .filter(function (t) {
        return t !== selected && ["A_DTS", "A_TRUEHD"].indexOf(t.codecId) >= 0;
      })
      .map(function (t) {
        return t.number;
      }),
    downmix: downmix,
    channels: Math.min(channelCount, 6),
    format: selected.codecId === "A_TRUEHD" ? "truehd" : flac ? "flac" : "dts",
    bitrate: bitrate,
    sampleRate: sampleRate,
    codecPrivate: codecPrivate,
    head: head.buffer,
    cueBytes: opening.cueBytes,
    request: opening.request
  };
}
module.exports = {
  openSource: openSource,
  videoCues: videoCues,
  cueAt: cueAt,
  prepare: prepare,
  prepareCompatible: prepareCompatible,
  ac3RateFor: ac3RateFor
};
