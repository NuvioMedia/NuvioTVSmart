/* Keep injected code ES5: it runs on the TV service runtimes. */
// Some live servers sign every segment path again on each playlist refresh.
// ExoPlayer matches segments by media sequence; Samsung AVPlay matches them by
// address, so it takes segments it already played for new ones and replays them
// (#2340). Keep the first address given to each media sequence of a playlist.
module.exports = function patchStableLiveSegments(source) {
  if (source.indexOf("/* NUVIO_STABLE_LIVE_SEGMENTS */") >= 0) return source;
  function replaceOnce(target, replacement) {
    var index = source.indexOf(target);
    if (index < 0 || source.indexOf(target, index + target.length) >= 0) {
      throw new Error("Unsupported media proxy playlist layout: " + target.slice(0, 60));
    }
    source = source.slice(0, index) + replacement + source.slice(index + target.length);
  }
  replaceOnce(
    "function getParserStream(virtualRoot,dest){",
    [
      "/* NUVIO_STABLE_LIVE_SEGMENTS */",
      "var nuvioLivePlaylists=[];",
      "function nuvioLivePlaylist(key,sequence){",
      "var entry=nuvioLivePlaylists.filter(function(item){return item.key===key})[0];",
      // A sequence that goes back means the server restarted its numbering.
      "if(!entry||sequence<entry.sequence){",
      "nuvioLivePlaylists=nuvioLivePlaylists.filter(function(item){return item.key!==key}).slice(-3);",
      "entry={key:key,lines:{}};nuvioLivePlaylists.push(entry)}",
      "entry.sequence=sequence;",
      "Object.keys(entry.lines).forEach(function(old){if(Number(old)<sequence)delete entry.lines[old]});",
      "return entry}",
      "function getParserStream(virtualRoot,dest,nuvioPlaylistKey){var nuvioPlaylist=null,nuvioSequence=0;"
    ].join("")
  );
  replaceOnce(
    'if(!line.startsWith("#")&&line.length>0)return parseUrl(line);',
    [
      "var nuvioMediaSequence=/^#EXT-X-MEDIA-SEQUENCE:\\s*(\\d+)/.exec(line);",
      "if(nuvioMediaSequence){nuvioSequence=Number(nuvioMediaSequence[1]);nuvioPlaylist=nuvioLivePlaylist(nuvioPlaylistKey,nuvioSequence)}",
      'if(!line.startsWith("#")&&line.length>0){',
      "if(!nuvioPlaylist)return parseUrl(line);",
      "var nuvioKey=nuvioSequence++;",
      "return nuvioPlaylist.lines[nuvioKey]||(nuvioPlaylist.lines[nuvioKey]=parseUrl(line))}"
    ].join("")
  );
  replaceOnce(
    "result.body.pipe(getParserStream(virtualRoot,dest))",
    "result.body.pipe(getParserStream(virtualRoot,dest,req.originalUrl))"
  );
  return source;
};
