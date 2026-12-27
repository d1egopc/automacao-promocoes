"use strict";
const fs = require("node:fs");
const path = require("node:path");
const {buildOrLoadReferenceIndex} = require("./gc-reference-index-builder");

// One bounded slice at a time, rotating over all discovered workspaces.
function createReferenceWarmup({dataDir, enabled, loadGuard, builder=buildOrLoadReferenceIndex,
  fsApi=fs.promises, setTimer=setInterval, clearTimer=clearInterval, intervalMs=15000, logger=console}) {
  let timer=null, busy=false, next=0;
  async function tick() {
    if (busy) return {skipped:true};
    busy=true;
    try {
      if (!enabled() || !loadGuard()) return {skipped:true};
      const root=await fsApi.lstat(dataDir);
      if (!root.isDirectory() || root.isSymbolicLink()) return {skipped:true};
      const dirs=await fsApi.readdir(path.join(dataDir,"clientes"),{withFileTypes:true});
      const ids=dirs.filter(x=>x.isDirectory()&&!x.isSymbolicLink()&&/^[A-Za-z0-9_-]+$/.test(x.name)).map(x=>x.name).sort();
      if (!ids.length || ids.length>64) return {skipped:true};
      const workspaceId=ids[next % ids.length]; next=(next+1)%ids.length;
      const result=await builder({dataDir,workspaceId,logger});
      try { logger.log("[GC-REFERENCE-WARMUP]",JSON.stringify({complete:result.complete===true,
        reason:result.reasonCode||"",bytes:Number(result.bytesProcessed||0),durationMs:Number(result.durationMs||0)})); } catch (_) {}
      return result;
    } catch (_) { return {complete:false,reasonCode:"REFERENCE_WARMUP_FAILED"}; }
    finally {busy=false;}
  }
  function start() {
    if (!enabled()) { if(timer){clearTimer(timer);timer=null;} return false; }
    if (!timer) { timer=setTimer(()=>{void tick();},intervalMs); timer.unref?.(); }
    return true;
  }
  return {start,tick};
}
module.exports={createReferenceWarmup};
