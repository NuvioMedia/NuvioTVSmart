import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const statsPatch = require("../services/tizen/runtime/usenet-stats-patch.cjs");

// The smallest runtime layout the patch anchors to: an NNTP URL parser, the worker module and the
// nzb route registration.
const fixture = [
  "function parseNntpUrl(url){var matches=[url];return!!(matches||[]).length&&{protocol:'nntps',host:url,port:563,user:'me'}}",
  "var mod={};(function(module){function NNTPWorker(opts){this.opts=opts}",
  "NNTPWorker.prototype.getArticle=function(group,article,cb){var self=this;self.onData(Buffer.from(article==='missing'?'430 no':'222 ok'));",
  "if(article==='missing')cb(new Error('430 No such article'));else if(article==='broken')cb(new Error('502 down'));else cb(null,null,Buffer.alloc(1000))};",
  "NNTPWorker.prototype.onData=function(){};",
  "module.exports=NNTPWorker})(mod);",
  "var enginefs={router:{routes:[],use:function(path,fn){this.routes.push({path:path,fn:fn})}}},nzbHttp={router:function(){return function(){}}};",
  'enginefs.router.use("/nzb",nzbHttp.router())',
  ";globalThis.__api={parse:parseNntpUrl,Worker:mod.exports,routes:enginefs.router.routes};"
].join("\n");

function call(routes, path, method = "GET") {
  const route = routes.find((entry) => entry.path === path);
  let body = null;
  let nexted = false;
  route.fn(
    { method },
    {
      headersSent: false,
      writeHead() {},
      end(text) {
        body = text;
      }
    },
    () => {
      nexted = true;
    }
  );
  return { body: body == null ? null : JSON.parse(body), nexted };
}

test("the live provider totals are read without draining and reset with each new session", () => {
  const context = vm.createContext({
    Buffer,
    process,
    Date,
    JSON,
    Object,
    Math,
    String,
    parseInt,
    Error,
    global: {}
  });
  context.globalThis = context;
  vm.runInContext(statsPatch(fixture), context);
  const { parse, Worker, routes } = context.__api;
  const worker = new Worker(parse("news.example.com"));
  worker.getArticle("g", "a1", () => {});
  worker.getArticle("g", "a2", () => {});
  worker.getArticle("g", "missing", () => {});
  worker.getArticle("g", "broken", () => {});

  const first = call(routes, "/nzb/provider-live").body;
  assert.equal(first.providers.length, 1);
  assert.equal(first.providers[0].server, "nntps://me@news.example.com:563");
  assert.equal(first.providers[0].articles, 2);
  assert.equal(first.providers[0].bytes, 2000);
  assert.equal(first.providers[0].missing, 1);
  assert.equal(first.providers[0].errors, 1);
  assert.ok(first.rssBytes > 0);

  // Draining the per-session statistics leaves the live totals alone.
  const drained = call(routes, "/nzb/provider-stats").body;
  assert.equal(drained.sessions[0].articles, 2);
  assert.equal(call(routes, "/nzb/provider-live").body.providers[0].articles, 2);

  // A new Usenet session starts from zero and the request still reaches the nzb router.
  assert.equal(call(routes, "/nzb/create", "POST").nexted, true);
  assert.deepEqual(call(routes, "/nzb/provider-live").body.providers, []);
});
