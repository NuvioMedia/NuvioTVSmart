/* Test build for #2340: lets the app read what the proxy received. ES5. */
module.exports = function patchLiveTrace(source) {
  function replaceOnce(target, replacement) {
    var index = source.indexOf(target);
    if (index < 0 || source.indexOf(target, index + target.length) >= 0) {
      throw new Error("Unsupported live trace layout: " + target.slice(0, 60));
    }
    source = source.slice(0, index) + replacement + source.slice(index + target.length);
  }
  replaceOnce(
    "var nuvioLivePlaylists=[];",
    [
      "var nuvioLivePlaylists=[],nuvioLiveTrace=[];",
      "function nuvioLiveLog(text){nuvioLiveTrace.push(new Date().toTimeString().slice(0,8)+\" \"+text);nuvioLiveTrace.splice(0,Math.max(0,nuvioLiveTrace.length-60))}",
      // Only segments of a tracked live playlist are logged.
      "function nuvioLiveSequence(address){var found=null;nuvioLivePlaylists.forEach(function(item){Object.keys(item.lines).forEach(function(key){if(item.lines[key]===address)found=key})});return found}"
    ].join("")
  );
  replaceOnce(
    "nuvioPlaylist=nuvioLivePlaylist(nuvioPlaylistKey,nuvioSequence)}",
    [
      "var nuvioBefore=nuvioLivePlaylists.filter(function(item){return item.key===nuvioPlaylistKey})[0];",
      "var nuvioKnown=nuvioBefore?Object.keys(nuvioBefore.lines).map(Number):[];",
      'nuvioLiveLog("playlist seq="+nuvioSequence+" had="+(nuvioKnown.length?Math.min.apply(null,nuvioKnown)+"-"+Math.max.apply(null,nuvioKnown):"none")+" host="+dest.host.length+":"+dest.host.slice(-6));',
      "nuvioPlaylist=nuvioLivePlaylist(nuvioPlaylistKey,nuvioSequence);if(nuvioPlaylist.repeat)nuvioLiveLog(\"OTHER SERVER ignored seq=\"+nuvioSequence)}"
    ].join("")
  );
  replaceOnce(
    'router.all("/:opts/:pathname(*)?",(function(req,res,next){',
    [
      'router.all("/:opts/:pathname(*)?",(function(req,res,next){',
      'if(req.params.opts==="nuvio-live-trace"){res.writeHead(200,{"Content-Type":"application/json","Access-Control-Allow-Origin":"*"});return res.end(JSON.stringify(nuvioLiveTrace.splice(0)))}',
      "var nuvioStarted=Date.now(),nuvioSn=nuvioLiveSequence(req.originalUrl),nuvioDone=false;",
      'if(!nuvioLiveTrace.started){nuvioLiveTrace.started=true;nuvioLiveLog("service node "+process.version)}',
      'var nuvioWhat=nuvioSn!==null?"segment "+nuvioSn:req.url.indexOf(".m3u8")>=0?"m3u8":"other";',
      'var nuvioEnd=function(how){return function(){if(!nuvioDone){nuvioDone=true;nuvioLiveLog(nuvioWhat+" "+req.method+" "+how+" status="+res.statusCode+" ms="+(Date.now()-nuvioStarted))}}};',
      'res.on("finish",nuvioEnd("sent"));res.on("close",nuvioEnd("CLOSED BY PLAYER"));'
    ].join("")
  );
  return source;
};
