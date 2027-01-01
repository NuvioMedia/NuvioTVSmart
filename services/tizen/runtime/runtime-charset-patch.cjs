/* Restores the character tables of the vendored media runtime. ES5 for TV runtimes. */
// The bundled file was saved with its UTF-8 bytes read as windows-1252, so every
// character outside ASCII became two or three. The charset tables were among
// them, and /subtitles.vtt answered 500 to any subtitle that was not UTF-8.
var CP1252 =
  "\u20ac\x81\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\x8d\u017d\x8f" +
  "\x90\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\x9d\u017e\u0178";

module.exports = function patchRuntimeCharsets(source) {
  var code = String(source || "");
  // A healthy or already restored file has characters windows-1252 cannot hold.
  if (new RegExp("[^\\x00-\\xff" + CP1252 + "]").test(code)) return code;
  var bytes = code.replace(new RegExp("[" + CP1252 + "]", "g"), function (character) {
    return String.fromCharCode(0x80 + CP1252.indexOf(character));
  });
  // Byte A0 was also saved as a plain space, which UTF-8 never has inside a character.
  bytes = bytes.replace(
    /[\xc2-\xdf] |[\xe0-\xef][\x80-\xbf ]{2}|[\xf0-\xf4][\x80-\xbf ]{3}/g,
    function (character) {
      return character.replace(/ /g, "\xa0");
    }
  );
  return Buffer.from(bytes, "binary").toString("utf8");
};
