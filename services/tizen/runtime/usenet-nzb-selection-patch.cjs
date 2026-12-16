/* Selects the requested season/episode video file inside an NZB pack. ES5 for TV runtimes. */
module.exports = function patchUsenetNzbSelection(source) {
  var code = String(source || "");
  if (code.indexOf("/* NUVIO_USENET_NZB_SELECTION */") !== -1) {
    return code;
  }
  var tizenTarget =
    'return fileNames=interestingFiles.map(fileMatcher.bind(null,"((.*)(\\\\.(MKV|MP4|AVI|TS)))")),';
  var webosTarget =
    'if(isVideoFile){fileNames=interestingFiles.map(fileMatcher.bind(null,"((.*)(\\\\.(MKV|MP4|AVI|TS)))")),';
  var tizenPosition = code.indexOf(tizenTarget);
  var webosPosition = code.indexOf(webosTarget);
  var useWebOs = webosPosition !== -1 && code.indexOf(webosTarget, webosPosition + webosTarget.length) === -1;
  if (useWebOs) {
    tizenPosition = -1;
  } else if (tizenPosition === -1 || code.indexOf(tizenTarget, tizenPosition + tizenTarget.length) !== -1) {
    throw new Error("Unsupported Usenet NZB runtime layout");
  }
  var helper =
    "/* NUVIO_USENET_NZB_SELECTION */" +
    "(function(){" +
    "var body=req&&req.body||{};" +
    "var list=interestingFiles;" +
    "if(!list||list.length<2)return;" +
    "function label(item){var first=item&&item[0]||{};return String(first.filename||first.subject||'').toLowerCase();}" +
    "function pick(token){var value=Number(body[token]);return body[token]!=null&&body[token]!==''&&isFinite(value)?value:null;}" +
    "var season=pick('season');" +
    "var episode=pick('episode');" +
    "var fileIdx=pick('fileIdx');" +
    "var must=String(body.fileMustInclude||'').trim().toLowerCase();" +
    "if(season==null&&episode==null&&!must&&fileIdx==null)return;" +
    "if(fileIdx!=null&&fileIdx>=0&&Math.floor(fileIdx)<list.length&&(season==null||episode==null)){" +
    "var chosen=list[Math.floor(fileIdx)];list.splice(Math.floor(fileIdx),1);list.unshift(chosen);return;" +
    "}" +
    "var episodePatterns=[];" +
    "if(season!=null&&episode!=null&&season>=0&&episode>=1){" +
    "var s=String(Math.floor(season)),e=String(Math.floor(episode));" +
    "episodePatterns=[" +
    "new RegExp('(?:^|[^a-z0-9])s0*'+s+'[ ._-]*e0*'+e+'(?![0-9])','i')," +
    "new RegExp('(?:^|[^a-z0-9])0*'+s+'x0*'+e+'(?![0-9])','i')," +
    "new RegExp('(?:^|[^a-z0-9])season[ ._-]*0*'+s+'[ ._-]*(?:episode|ep)[ ._-]*0*'+e+'(?![0-9])','i')" +
    "];" +
    "}" +
    "var ranked=list.map(function(item,index){" +
    "var text=label(item),score=0;" +
    "if(must&&text.indexOf(must)!==-1)score+=100;" +
    "for(var i=0;i<episodePatterns.length;i+=1){if(episodePatterns[i].test(text)){score+=60;break;}}" +
    "return {item:item,index:index,score:score};" +
    "});" +
    "if(!ranked.some(function(entry){return entry.score>0;}))return;" +
    "ranked.sort(function(left,right){return right.score-left.score||left.index-right.index;});" +
    "for(var i=0;i<ranked.length;i+=1)list[i]=ranked[i].item;" +
    "})();";
  if (useWebOs) {
    return code.replace(
      webosTarget,
      'if(isVideoFile){' + helper + webosTarget.slice('if(isVideoFile){'.length)
    );
  }
  return code.replace(tizenTarget, helper + tizenTarget);
};
