/* Keep injected code ES5: it runs on the TV service runtimes. */
// Some live servers sign every segment path again on each playlist refresh.
// ExoPlayer matches segments by media sequence; Samsung AVPlay matches them by
// address, so it takes segments it already played for new ones and replays them
// (#2340). Keep the first address given to each media sequence of a playlist.
// The same playlist address can also be answered in turn by two servers with
// their own numbering. Mixing them replays scenes and breaks the decoder, so
// stay with one server and repeat its last playlist while the other answers.
// Reopening the channel starts a new key, so a server that is gone is left then.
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
      // shortcut: a slow server can skip segments, so up to 30 missing ones still
      // count as the same server; compare content if two servers get that close.
      "var follows=entry&&sequence>=entry.sequence&&sequence<=entry.next+30;",
      "if(entry&&!follows&&entry.text)return{repeat:entry.text};",
      "if(!follows){",
      "nuvioLivePlaylists=nuvioLivePlaylists.filter(function(item){return item.key!==key}).slice(-3);",
      "entry={key:key,lines:{},next:sequence};nuvioLivePlaylists.push(entry)}",
      "entry.sequence=sequence;",
      "Object.keys(entry.lines).forEach(function(old){if(Number(old)<sequence)delete entry.lines[old]});",
      "return entry}",
      "function getParserStream(virtualRoot,dest,nuvioPlaylistKey){var nuvioPlaylist=null,nuvioSequence=0,nuvioOutput=\"\";"
    ].join("")
  );
  replaceOnce(
    'if(!line.startsWith("#")&&line.length>0)return parseUrl(line);',
    [
      "var nuvioMediaSequence=/^#EXT-X-MEDIA-SEQUENCE:\\s*(\\d+)/.exec(line);",
      "if(nuvioMediaSequence){nuvioSequence=Number(nuvioMediaSequence[1]);nuvioPlaylist=nuvioLivePlaylist(nuvioPlaylistKey,nuvioSequence)}",
      'if(!line.startsWith("#")&&line.length>0){',
      "if(!nuvioPlaylist||nuvioPlaylist.repeat)return parseUrl(line);",
      "var nuvioKey=nuvioSequence++;nuvioPlaylist.next=Math.max(nuvioPlaylist.next,nuvioSequence);",
      "return nuvioPlaylist.lines[nuvioKey]||(nuvioPlaylist.lines[nuvioKey]=parseUrl(line))}"
    ].join("")
  );
  // The choice needs the media sequence, so the playlist is sent once complete.
  replaceOnce(
    "lines.forEach((function(line){push(parseLine(line)+eol)}))",
    "lines.forEach((function(line){nuvioOutput+=parseLine(line)+eol}))"
  );
  replaceOnce("var push=this.push.bind(this);", "");
  replaceOnce(
    "done(null,parseLine(partialLine))",
    [
      "nuvioOutput+=parseLine(partialLine);",
      "if(nuvioPlaylist){if(nuvioPlaylist.repeat)nuvioOutput=nuvioPlaylist.repeat;else nuvioPlaylist.text=nuvioOutput}",
      // Node 4 ignores data given to the flush callback.
      "this.push(nuvioOutput),done()"
    ].join("")
  );
  replaceOnce(
    "result.body.pipe(getParserStream(virtualRoot,dest))",
    "result.body.pipe(getParserStream(virtualRoot,dest,req.originalUrl))"
  );
  return source;
};
