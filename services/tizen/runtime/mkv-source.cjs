/* global module, require */
"use strict";

var createFilter = require("./mkv-filter.cjs");
var MAX_BYTES = 8 * 1024 * 1024;

function check(valid) {
  if (!valid) throw Error("Unsupported Matroska range");
}

// One source per session. All offsets are absolute and ends are exclusive.
function create(reader, url, trackNumbers, lookup) {
  var filter = createFilter(reader);
  var context = reader.createRangeRequestContext();
  context.strictMkvRange = true;
  context.lookup = lookup;
  var size, header, tail, meta, offsets;
  var cache = [],
    pending = Object.create(null);

  function read(start, end, retry) {
    var length = end - start;
    check(url && length > 0 && length <= MAX_BYTES);
    return reader.requestRange(url, start, end - 1, length, 0, context).then(
      function (result) {
        check(url && result.statusCode === 206 && result.buffer.length === length);
        check(size ? result.totalSize === size : Number.isSafeInteger(result.totalSize));
        size = result.totalSize;
        return result.buffer;
      },
      function (error) {
        var status = error && error.details && error.details.statusCode;
        if (
          !url ||
          retry ||
          (status && status < 500 && status !== 408) ||
          (error && error.code === "RANGE_MISMATCH")
        )
          throw Error("Matroska range unavailable");
        return read(start, end, true);
      }
    );
  }

  function init() {
    return Promise.resolve()
      .then(function () {
        check(
          Array.isArray(trackNumbers) && trackNumbers.length >= 32 && trackNumbers.length <= 128
        );
        return read(0, 256 * 1024);
      })
      .then(function (data) {
        meta = filter.header(data, size, trackNumbers);
        header = data.slice(0, meta.first);
        return read(meta.cues, size);
      })
      .then(function (data) {
        tail = data;
        offsets = filter.index(data, meta, trackNumbers);
        for (var i = 1; i < offsets.length; i++) {
          var length = offsets[i] - offsets[i - 1];
          check(length > 0 && length <= MAX_BYTES);
        }
        // Reject unsupported blocks before giving a local URL to AVPlay.
        return piece(meta.first);
      })
      .then(function () {
        check(url);
        return { size: size };
      });
  }

  // Fetch only the group of complete Clusters containing the requested byte.
  // AVPlay can probe the same group concurrently or seek back into it.
  function piece(pos) {
    check(url && offsets && Number.isSafeInteger(pos) && pos >= 0 && pos < size);
    if (pos < meta.first) return Promise.resolve([0, header]);
    if (pos >= meta.cues) return Promise.resolve([meta.cues, tail]);
    var low = 0,
      high = offsets.length - 1;
    while (high - low > 1) {
      var mid = Math.floor((low + high) / 2);
      if (offsets[mid] <= pos) low = mid;
      else high = mid;
    }
    var start = offsets[low];
    for (var i = 0; i < cache.length; i++) {
      if (cache[i][0] === start) return Promise.resolve(cache[i]);
    }
    if (pending[start]) return pending[start];
    check(Object.keys(pending).length < 3);
    pending[start] = read(start, offsets[high])
      .then(function (data) {
        check(url);
        try {
          filter.filterClusters(data, meta);
        } catch (error) {
          if (start === meta.first) throw error;
          // Past startup, one odd Cluster must not end playback: AVPlay gets it
          // as direct playback would. Blanks keep every length, so it stays valid.
        }
        var result = [start, data];
        if (cache.length >= 2) cache.shift();
        cache.push(result);
        return result;
      })
      .then(
        function (result) {
          delete pending[start];
          return result;
        },
        function (error) {
          delete pending[start];
          throw error;
        }
      );
    return pending[start];
  }

  function close() {
    if (!url) return;
    url = header = tail = meta = offsets = null;
    cache = [];
    reader.cancelRequestContext(context);
  }

  return { init: init, piece: piece, close: close };
}
module.exports = create;
