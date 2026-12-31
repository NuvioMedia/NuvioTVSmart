/* global module */
"use strict";

// Replace whole elements with same-length Matroska Voids. AVPlay can still
// seek by the original byte offsets, including inside a Cluster.
function blank(data, start, end) {
  var width = 1;
  while (end - start - 1 - width >= Math.pow(128, width) - 1) width++;
  data[start] = 0xec;
  var size = end - start - 1 - width;
  data.writeUIntBE(size, start + 1, width);
  data[start + 1] |= 256 >> width;
  data.fill(0, start + 1 + width, end);
}

function check(valid) {
  if (!valid) throw Error("Unsupported Matroska layout");
}

function createFilter(reader) {
  function element(data, pos, end, partial) {
    var entry = reader.readElement(data, pos, end, partial);
    // Rewriting a child would invalidate its parent's CRC-32.
    check(entry && !entry.unknownSize && entry.id !== 0xbf);
    return entry;
  }

  function each(data, parent, visit) {
    var count = 0;
    for (var pos = parent.dataStart; pos < parent.dataEnd;) {
      check(++count <= 131072);
      var entry = element(data, pos, parent.dataEnd, false);
      visit(entry);
      pos = entry.dataEnd;
    }
  }

  function child(data, parent, id) {
    var found = null;
    each(data, parent, function (entry) {
      if (entry.id !== id) return;
      check(!found);
      found = entry;
    });
    return found;
  }

  function unsigned(data, entry) {
    check(entry && entry.dataEnd > entry.dataStart && entry.dataEnd - entry.dataStart <= 8);
    var n = 0;
    for (var p = entry.dataStart; p < entry.dataEnd; p++) n = n * 256 + data[p];
    check(Number.isSafeInteger(n));
    return n;
  }

  // TrackUID may use all 64 bits.
  function uid(data, entry) {
    check(entry && entry.dataEnd > entry.dataStart && entry.dataEnd - entry.dataStart <= 8);
    return data.toString("hex", entry.dataStart, entry.dataEnd).replace(/^0+/, "");
  }

  function header(data, size, numbers) {
    var ebml = element(data, 0, data.length, false);
    check(ebml.id === 0x1a45dfa3);
    var segment = element(data, ebml.dataEnd, data.length, true);
    check(segment.id === 0x18538067 && segment.declaredDataEnd === size);
    var tracks, first, tags;
    for (var pos = segment.dataStart; pos < data.length;) {
      var entry = element(data, pos, data.length, true);
      if (entry.id === 0x1f43b675) {
        first = pos;
        break;
      }
      if (entry.id === 0x1654ae6b) {
        check(!tracks);
        tracks = entry;
      } else if (entry.id === 0x1254c367) {
        check(!tags);
        tags = entry;
      }
      pos = entry.dataEnd;
    }
    check(first && tracks);
    var parsed = reader.parseHeader(data.slice(0, first), size);
    check(
      parsed.cuesOffset > first && parsed.cuesOffset < size && parsed.timecodeScaleNs === 1000000
    );
    var meta = {
      base: segment.dataStart,
      first: first,
      cues: parsed.cuesOffset,
      kinds: Object.create(null),
      uids: Object.create(null)
    };
    var index = 0,
      audio = 0,
      subtitles = 0;
    each(data, tracks, function (entry) {
      if (entry.id === 0xec) return;
      check(entry.id === 0xae);
      var track = parsed.tracks[index++];
      var n = unsigned(data, child(data, entry, 0xd7));
      var key = uid(data, child(data, entry, 0x73c5));
      check(n && key && !meta.kinds[n] && !meta.uids[key] && track && track.number === n);
      var kind = unsigned(data, child(data, entry, 0x83));
      meta.kinds[n] = meta.uids[key] = kind;
      if (kind === 1) {
        check(!meta.video);
        meta.video = n;
      } else if (kind === 2) {
        audio++;
      } else {
        // The text reader selects from the original file by ordinal.
        check(kind === 17 && numbers[subtitles++] === n && track.codecId === "S_TEXT/UTF8");
        check(!child(data, entry, 0x6d80) && !child(data, entry, 0x23314f));
        blank(data, entry.start, entry.dataEnd);
      }
    });
    check(meta.video && audio && subtitles === numbers.length && index === parsed.tracks.length);
    if (tags) filterTags(data, tags, meta);
    return meta;
  }

  // Compact only inside Cues/Tags. Keep their outer bounds and SeekHead intact.
  function compact(data, parent, keep) {
    var next = parent.dataStart;
    each(data, parent, function (entry) {
      if (!keep(entry)) return;
      if (next !== entry.start) data.copy(data, next, entry.start, entry.dataEnd);
      next += entry.dataEnd - entry.start;
    });
    if (next < parent.dataEnd) blank(data, next, parent.dataEnd);
  }

  function filterTags(data, tags, meta) {
    compact(data, tags, function (tag) {
      if (tag.id === 0xec) return true;
      check(tag.id === 0x7373);
      var targets = child(data, tag, 0x63c0);
      var target = targets && child(data, targets, 0x63c5);
      return !target || meta.uids[uid(data, target)] !== 17;
    });
  }

  function index(data, meta, numbers) {
    var offsets = [],
      lastTime = -1,
      indexed = Object.create(null),
      recent = [],
      dense = false;
    each(data, { dataStart: 0, dataEnd: data.length }, function (entry) {
      if (entry.id === 0x1c53bb6b) {
        check(entry.start === 0);
        compact(data, entry, function (point) {
          if (point.id === 0xec) return true;
          check(point.id === 0xbb);
          var position = child(data, point, 0xb7);
          check(position);
          var n = unsigned(data, child(data, position, 0xf7));
          var offset = meta.base + unsigned(data, child(data, position, 0xf1));
          var time = unsigned(data, child(data, point, 0xb3));
          check(meta.kinds[n] && offset >= meta.first && offset < meta.cues);
          if (n === meta.video) {
            check(time > lastTime && offsets.length < 50000);
            offsets.push(offset);
            lastTime = time;
          }
          if (meta.kinds[n] !== 17) return true;
          var relative = child(data, position, 0xf0);
          if (relative) check(offset + unsigned(data, relative) < meta.cues);
          // The same 46 tracks played cleanly with sparse cues (#2722).
          // Limit the workaround to bursts close to the observed 38 tracks
          // in 17 seconds. Keep only the 32 most recently active tracks.
          if (!dense) {
            check(!recent.length || time >= indexed[recent[recent.length - 1]]);
            var previous = recent.indexOf(n);
            if (previous >= 0) recent.splice(previous, 1);
            recent.push(n);
            if (recent.length > 32) recent.shift();
            dense = recent.length === 32 && time - indexed[recent[0]] <= 20000;
          }
          indexed[n] = time;
          return false;
        });
      } else if (entry.id === 0x1254c367) {
        filterTags(data, entry, meta);
      } else check(entry.id === 0xec);
    });
    check(
      dense &&
        offsets[0] === meta.first &&
        numbers.every(function (n) {
          return indexed[n] != null;
        })
    );
    offsets.push(meta.cues);
    return offsets;
  }

  function filterClusters(data, meta) {
    var video = false;
    each(data, { dataStart: 0, dataEnd: data.length }, function (cluster) {
      check(cluster.id === 0x1f43b675);
      unsigned(data, child(data, cluster, 0xe7));
      each(data, cluster, function (entry) {
        if (entry.id !== 0xa3 && entry.id !== 0xa0) {
          check(entry.id === 0xe7 || entry.id === 0xa7 || entry.id === 0xab || entry.id === 0xec);
          return;
        }
        var block = entry.id === 0xa3 ? entry : child(data, entry, 0xa1);
        check(block);
        // Block and SimpleBlock start with a VINT track number.
        var pos = block.dataStart;
        var width = Math.clz32(data[pos]) - 23;
        check(width <= 8 && pos + width + 3 <= block.dataEnd);
        var n = data[pos] - (256 >> width);
        for (var i = 1; i < width; i++) n = n * 256 + data[pos + i];
        check(Number.isSafeInteger(n) && meta.kinds[n]);
        if (n === meta.video) video = true;
        if (meta.kinds[n] === 17) {
          check(entry.id === 0xa0 && !(data[pos + width + 2] & 6));
          check(block.dataEnd - pos < 65536 && unsigned(data, child(data, entry, 0x9b)) > 0);
          blank(data, entry.start, entry.dataEnd);
        }
      });
    });
    check(video);
  }

  return { header: header, index: index, filterClusters: filterClusters };
}
module.exports = createFilter;
