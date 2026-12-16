/* global module */
// Collects per-provider NNTP statistics from the vendored EngineFS runtime for
// the stats store, and exposes a draining endpoint the app calls after playback.
// Keep injected code ES5 for Tizen 5/Node 4.
module.exports = function patchUsenetStats(source) {
  var code = String(source || "");
  if (code.indexOf("/* NUVIO_USENET_STATS */") !== -1) {
    return code;
  }
  var parseTarget = "function parseNntpUrl(url){";
  if (code.indexOf(parseTarget) === -1 || code.indexOf(parseTarget, code.indexOf(parseTarget) + 1) !== -1) {
    throw new Error("Unsupported Usenet stats runtime layout: parseNntpUrl");
  }
  var returnTarget = "return!!(matches||[]).length&&{protocol:";
  if (code.indexOf(returnTarget) === -1 || code.indexOf(returnTarget, code.indexOf(returnTarget) + 1) !== -1) {
    throw new Error("Unsupported Usenet stats runtime layout: parseNntpUrl result");
  }
  code = code.replace(
    parseTarget,
    "var __nuvioUsenetSid=0;" + parseTarget
  );
  code = code.replace(
    returnTarget,
    "return!!(matches||[]).length&&{_nuvioSid:++__nuvioUsenetSid,protocol:"
  );

  var workerTarget = "module.exports=NNTPWorker}";
  if (code.indexOf(workerTarget) === -1 || code.indexOf(workerTarget, code.indexOf(workerTarget) + 1) !== -1) {
    throw new Error("Unsupported Usenet stats runtime layout: NNTPWorker");
  }
  var workerTracker = [
    "/* NUVIO_USENET_STATS */",
    "(function(){",
    "function store(){var g=global;if(!g.__nuvioUsenetStats)g.__nuvioUsenetStats={sessions:{}};return g.__nuvioUsenetStats;}",
    "function account(opts){",
    "var proto=String(opts.protocol||'nntp').toLowerCase();",
    "var host=String(opts.host||'');",
    "var port=parseInt(opts.port,10)||0;",
    "var user=opts.user==null?'':String(opts.user);",
    "return proto+'://'+(user?encodeURIComponent(user)+'@':'')+host+':'+port;",
    "}",
    "function entryFor(opts){",
    "if(!opts||opts._nuvioSid==null)return null;",
    "var st=store(),key=account(opts)+'\\n'+opts._nuvioSid;",
    "if(!st.sessions[key])st.sessions[key]={server:account(opts),articles:0,bytes:0,missing:0,errors:0,ttfbMs:0,ttfbSeen:false};",
    "return st.sessions[key];",
    "}",
    "var origGet=NNTPWorker.prototype.getArticle;",
    "var origOnData=NNTPWorker.prototype.onData;",
    "NNTPWorker.prototype.getArticle=function(group,article,cb){",
    "var self=this;",
    "this._nuvioArticleAt=Date.now();",
    "this._nuvioTtfbPending=true;",
    "if(!this.opts||this.opts._nuvioSid==null)return origGet.call(this,group,article,cb);",
    "return origGet.call(this,group,article,function(err){",
    "var entry=entryFor(self.opts);",
    "if(entry){",
    "if(err){var text=String(err);if(/^43[0-9]/.test(text)||/\\b430\\b/.test(text))entry.missing+=1;else entry.errors+=1;}",
    "else{entry.articles+=1;var body=arguments[2];entry.bytes+=body&&body.length?body.length:0;}",
    "}",
    "if(typeof cb==='function')return cb.apply(this,arguments);",
    "});",
    "};",
    "NNTPWorker.prototype.onData=function(buffer){",
    "if(this.opts&&this.opts._nuvioSid!=null&&this._nuvioTtfbPending&&this._nuvioArticleAt){",
    "var code=buffer&&buffer.length>=3?buffer.toString('ascii',0,3):'';",
    "if(/^2/.test(code)){",
    "var entry=entryFor(this.opts);",
    "if(entry&&!entry.ttfbSeen){entry.ttfbSeen=true;entry.ttfbMs=Math.max(0,Date.now()-this._nuvioArticleAt);}",
    "this._nuvioTtfbPending=false;",
    "}",
    "}",
    "return origOnData.apply(this,arguments);",
    "};",
    "})();"
  ].join("");
  code = code.replace(workerTarget, workerTracker + workerTarget);

  var routeTarget = 'enginefs.router.use("/nzb",nzbHttp.router())';
  var routePosition = code.indexOf(routeTarget);
  if (routePosition === -1 || code.indexOf(routeTarget, routePosition + routeTarget.length) !== -1) {
    throw new Error("Unsupported Usenet stats runtime layout: nzb route");
  }
  var route = [
    "/* NUVIO_USENET_STATS_ROUTE */",
    "(function(){",
    "function drain(req,res){",
    "var g=global,st=g.__nuvioUsenetStats;",
    "var sessions=[];",
    "if(st&&st.sessions){",
    "Object.keys(st.sessions).forEach(function(key){",
    "var s=st.sessions[key];",
    "if(s.articles+s.missing+s.errors>0||s.ttfbSeen){",
    "sessions.push({server:s.server,articles:s.articles,bytes:s.bytes,missing:s.missing,errors:s.errors,ttfbMs:s.ttfbSeen?s.ttfbMs:0});",
    "}",
    "delete st.sessions[key];",
    "});",
    "}",
    "var body=JSON.stringify({sessions:sessions});",
    "res.writeHead(200,{\"Content-Type\":\"application/json; charset=utf-8\",\"Cache-Control\":\"no-store\"});",
    "res.end(body);",
    "}",
    "enginefs.router.use(\"/nzb/provider-stats\",function(req,res,next){",
    "if(req.method!==\"GET\"&&req.method!==\"POST\")return next();",
    "try{drain(req,res);}catch(e){if(!res.headersSent){res.writeHead(500,{\"Content-Type\":\"application/json\"});}res.end(\"{\\\"sessions\\\":[]}\");}",
    "});",
    "})();"
  ].join("");
  return code.replace(routeTarget, route + routeTarget);
};
