/* global module */
// Exposes Android's NNTP provider connection tuner over the local EngineFS runtime.
// The measuring code lives in usenet-provider-tune.cjs next to this file on the TV.
// Keep injected code ES5 for Tizen 5/Node 4.
module.exports = function patchUsenetProviderTune(source) {
  var code = String(source || "");
  if (code.indexOf("/* NUVIO_USENET_PROVIDER_TUNE */") !== -1) {
    return code;
  }
  var target = 'enginefs.router.use("/nzb",nzbHttp.router())';
  var position = code.indexOf(target);
  if (position === -1 || code.indexOf(target, position + target.length) !== -1) {
    throw new Error("Unsupported Usenet provider tune runtime layout");
  }
  var handler = [
    "/* NUVIO_USENET_PROVIDER_TUNE */",
    "(function(){",
    "function core(){",
    "try{return require(\"./usenet-provider-tune.cjs\");}catch(e){return require(\"../../tizen/runtime/usenet-provider-tune.cjs\");}",
    "}",
    "function tuner(){",
    "if(!global.__nuvioUsenetProviderTuner)global.__nuvioUsenetProviderTuner=core().createTuner();",
    "return global.__nuvioUsenetProviderTuner;",
    "}",
    "function reply(res,value){",
    "if(res.headersSent)return;",
    "res.writeHead(200,{\"Content-Type\":\"application/json; charset=utf-8\",\"Cache-Control\":\"no-store\"});",
    "res.end(JSON.stringify(value));",
    "}",
    "enginefs.router.use(\"/nzb/provider-tune/status\",function(req,res,next){",
    "if(req.method!==\"GET\")return next();",
    "try{reply(res,tuner().status());}catch(e){reply(res,{running:false,stopped:false,progress:null,outcome:null,error:String(e&&e.message||e)});}",
    "});",
    "enginefs.router.use(\"/nzb/provider-tune/start\",function(req,res,next){",
    "if(req.method!==\"POST\")return next();",
    "try{reply(res,tuner().start(req&&req.body||{}));}catch(e){reply(res,{ok:false,error:\"failed\"});}",
    "});",
    "enginefs.router.use(\"/nzb/provider-tune/stop\",function(req,res,next){",
    "if(req.method!==\"POST\")return next();",
    "try{tuner().stop();reply(res,{ok:true});}catch(e){reply(res,{ok:false});}",
    "});",
    "})();"
  ].join("");
  return code.replace(target, handler + target) + "\n/* NUVIO_USENET_PROVIDER_TUNE */\n";
};
