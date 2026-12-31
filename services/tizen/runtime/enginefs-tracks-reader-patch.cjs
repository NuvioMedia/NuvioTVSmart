/* Fixes the vendored embedded-track reader behind /tracks. ES5 for TV runtimes. */
// Seen on a Tizen 5.0 TV (EngineFS on Node 4.4.3), where /tracks never
// answered and, once its Buffer gaps were filled, froze the whole service:
// 1. After each range read the reader stored the chunk length as the next
//    offset instead of advancing by it, so it re-read the second range
//    (16384-32767) forever.
// 2. Every chunk that arrives is handed to the decoder, but the Matroska
//    decoder parses each chunk as if it began at the file start. A later
//    chunk starts mid-element, an element size of 0 is read, and the parse
//    loop never advances: the service's only thread spins forever.
// So the parse loops stop on an element that cannot advance, and one chunk is
// decoded at a time; a seek the decoder asks for (MP4 moov lookup) re-arms it.
// 3. The Matroska decoder only parses the first chunk, so a Tracks element
//    larger than it (anime releases carry one ASS header per subtitle track)
//    loses every track past the cut: the subtitle menu shows only the first
//    few. When the element is cut, read the file prefix again up to the
//    element end, once, so files that fit are untouched and the extra range
//    request stays bounded to 1 MiB.
// 4. The Matroska decoder does not know FlagForced, so /tracks never said that
//    a subtitle is forced and only its name could tell.
var MARKER = "/* NUVIO_TRACKS_READER_FIXES */";
var TRACKS_READ_LIMIT = 1048576;
var MATROSKA_DECODE =
  '{key:"_decode",value:function(e){return new Promise((function(n,t){var r=X(e).find((function(e){return"Segment"===e.name}));if(!r)return t();var a=X(r.data).find((function(e){return"Tracks"===e.name}));if(!a)return t();n(a)}))}}';
var MATROSKA_DECODE_FIXED =
  '{key:"_decode",value:function(e,d){var s=this;return new Promise((function(n,t){' +
  'var r=X(e).find((function(e){return"Segment"===e.name}));if(!r)return t();' +
  'var a=X(r.data).find((function(e){return"Tracks"===e.name}));' +
  "if(!a){if(!(r.data.length<r.dataSize))return t();if(d&&" +
  TRACKS_READ_LIMIT +
  ">(s.__nuvioTracksRead||0))return s.__nuvioTracksRead=" +
  TRACKS_READ_LIMIT +
  ",void d(0," +
  TRACKS_READ_LIMIT +
  ");return t()}" +
  "if(a.data.length<a.dataSize){var h=e.length+(a.dataSize-a.data.length)," +
  "c=Math.min(h," +
  TRACKS_READ_LIMIT +
  ");if(d&&h>(s.__nuvioTracksRead||0)&&c>e.length)" +
  "return s.__nuvioTracksRead=c,void d(0,c)}" +
  "n(a)}))}}";

var FORCED_FLAG_EDITS = [
  ['86:"CodecID"}', '86:"CodecID","55AA":"FlagForced"}'],
  [
    'codecID:e.find((function(e){return"CodecID"===e.name}))}',
    'codecID:e.find((function(e){return"CodecID"===e.name})),flagForced:e.find((function(e){return"FlagForced"===e.name}))}'
  ],
  ["return{id:f,type:c,lang:l,label:s,codec:d}}));n(a)", "return{id:f,type:c,lang:l,label:s,codec:d,forced:!!e.flagForced&&1===G(e.flagForced.data)}}));n(a)"]
];

// options.legacyTrustedCa: Tizen only. The webOS service runs Node 8, whose
// default roots are current, so it never asks for this and the shared bundle
// gets no require of the Tizen-only helper.
module.exports = function patchEngineFsTracksReader(source, options) {
  var code = String(source || "");
  if (code.indexOf(MARKER) !== -1) {
    return code;
  }
  var patched = code.replace(
    /([A-Za-z_$][\w$]*)\.bytesRead\+=([A-Za-z_$][\w$]*)\.length,\1\.bytesOffset=\2\.length/g,
    "$1.bytesRead+=$2.length,$1.bytesOffset+=$2.length"
  );
  patched = patched.replace(
    /for\(var ([A-Za-z_$][\w$]*)=\[\],([A-Za-z_$][\w$]*)=0;\2<([A-Za-z_$][\w$]*)\.length;\)\{var ([A-Za-z_$][\w$]*)=([A-Za-z_$][\w$]*)\(\3,\2\);\1\.push\(\4\),\2\+=\4\.size\}return \1/g,
    "for(var $1=[],$2=0;$2<$3.length;){var $4=$5($3,$2);if(!($4.size>0))break;$1.push($4),$2+=$4.size}return $1"
  );
  var seek =
    /([A-Za-z_$][\w$]*)=function\(([A-Za-z_$][\w$]*),([A-Za-z_$][\w$]*)\)\{([A-Za-z_$][\w$]*)\.pause\(\),\4\.bytesOffset=\2,\4\.chunkSize=null!=\3\?\3:15728640,\4\.resume\(\)\}/;
  var seekMatch = seek.exec(patched);
  if (seekMatch) {
    var readerName = seekMatch[4];
    patched = patched.replace(
      seek,
      "$1=function($2,$3){$4.__nuvioDecoding=!1,$4.pause(),$4.bytesOffset=$2,$4.chunkSize=null!=$3?$3:15728640,$4.resume()}"
    );
    patched = patched.replace(
      /([A-Za-z_$][\w$]*)\?\(\1\.decode\(([A-Za-z_$][\w$]*),([A-Za-z_$][\w$]*)\)\.then\(([A-Za-z_$][\w$]*)\)\.catch\(([A-Za-z_$][\w$]*)\),\[2\]\)/,
      "$1?(" +
        readerName +
        ".__nuvioDecoding||(" +
        readerName +
        ".__nuvioDecoding=!0,$1.decode($2,$3).then($4).catch($5)),[2])"
    );
  }
  patched = patched.replace(MATROSKA_DECODE, MATROSKA_DECODE_FIXED);
  FORCED_FLAG_EDITS.forEach(function (edit) {
    patched = patched.replace(edit[0], edit[1]);
  });
  if (options && options.legacyTrustedCa) {
    // 5. The remote range reader (follow-redirects) uses Node's built-in roots,
    //    which on Node 4.4.3 reject current CAs such as ISRG Root X1 (#1984).
    //    On legacy Node, verify against the bundled plugin-ca.pem roots. The ca
    //    option survives a redirect to https; plain-http requests ignore it, and
    //    newer runtimes get no ca option and keep their default store.
    patched = patched.replace(
      /\("http:"===([A-Za-z_$][\w$]*)\?([A-Za-z_$][\w$]*):([A-Za-z_$][\w$]*)\)\.get\(([A-Za-z_$][\w$]*)\.url,\{headers:([A-Za-z_$][\w$]*)\},([A-Za-z_$][\w$]*)\)/,
      '("http:"===$1?$2:$3).get($4.url,{headers:$5,ca:require("./legacy-trusted-ca.cjs")()||void 0},$6)'
    );
  }
  return patched === code ? code : patched + "\n" + MARKER + "\n";
};
