"use strict";
const fs = require("node:fs");
const { spawn } = require("node:child_process");
const local = new Set();
async function acquire(file) {
  if (process.platform === "win32") {
    if (local.has(file)) return null;
    local.add(file);
    return async () => { local.delete(file); };
  }
  let handle;
  try {
    handle = await fs.promises.open(file, fs.constants.O_CREAT | fs.constants.O_RDWR | fs.constants.O_NOFOLLOW, 0o600);
    const stat = await handle.stat();
    if (!stat.isFile() || stat.nlink !== 1) throw new Error("invalid_lock");
  } catch (_) { await handle?.close().catch(() => {}); return null; }
  return new Promise(resolve => {
    let settled = false;
    const child = spawn("/bin/sh", ["-c", "/usr/bin/flock -n 3 || exit 1; printf R; exec /bin/cat >/dev/null"],
      { stdio:["pipe","pipe","ignore",handle.fd] });
    child.stdin.on("error", () => {});
    const timer=setTimeout(() => { if(!settled){settled=true;child.kill();handle.close().catch(()=>{});resolve(null);} }, 2000);
    const fail=() => { if(!settled){ settled=true;clearTimeout(timer);handle.close().catch(()=>{});resolve(null); } };
    child.once("error",fail); child.once("exit",fail);
    child.stdout.once("data", () => {
      if(settled) return;
      settled=true; clearTimeout(timer);
      resolve(async () => { if(child.stdin.writable) child.stdin.end(); await new Promise(done => {
        if(child.exitCode!==null || child.signalCode!==null) return done();
        child.once("exit",done); setTimeout(() => { child.kill(); done(); },2000).unref();
      }); await handle.close(); });
    });
  });
}
module.exports = { acquire };
