"use strict";
// Offline, hash-pinned image build only. No production state or auth paths.
const fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto");
const pins = {
  "node_modules/@whiskeysockets/baileys/lib/Socket/messages-recv.js": {
    "before": "0f0b8333d8a4946bc169ec17fb6e77e4f46b3473231a778dadc51b096d70e8ed",
    "after": "1c36c2b48b39b95785d6fee817d413c65577e26aafddbeddb61ff0f581b74c4f"
  },
  "node_modules/libsignal/src/session_cipher.js": {
    "before": "c780716a93834b160a6e5e509bd57dbce41446beb51e7dcd9fab98b45c18f1fc",
    "after": "5091546d0ae5e32f2b9ca2d02da28829f0554c78d554a1d89a044a3a89e01c1c"
  }
};
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
function replaceOne(text, before, after) {
  if (text.split(before).length !== 2) throw Error("g69_anchor_mismatch");
  return text.replace(before, after);
}
function transform(file, input) {
  const pin = pins[file];
  if (!pin || hash(input) !== pin.before) throw Error("g69_source_hash_mismatch");
  let output = input.toString("utf8");
  if (file.endsWith("/messages-recv.js")) {
    // The outer receipt handler still acknowledges the retry request.
    const read = "        const msgs = await Promise.all(ids.map(id => getMessage({ ...key, id })));";
    output = replaceOne(output, read, read + "\n        if (!msgs.some(Boolean)) return;");
  } else {
    // Keep the same per-address FIFO, attempts, state, errors and successful return.
    const loop = "        for (const session of sessions) {";
    output = replaceOne(output, loop, "        let nextYield = performance.now() + 6;\n" + loop);
    const push = "                errs.push(e);";
    output = replaceOne(output, push, push + `
                if (performance.now() >= nextYield) {
                    await new Promise(resolve => setImmediate(resolve));
                    nextYield = performance.now() + 6;
                }`);
  }
  if (hash(output) !== pin.after) throw Error("g69_result_hash_mismatch");
  return output;
}
function apply(root, mode) {
  if (!path.isAbsolute(root) || !["--apply","--check"].includes(mode)) throw Error("g69_invalid_arguments");
  const writes = [];
  for (const [file,pin] of Object.entries(pins)) {
    const target = path.join(root,file);
    if (!fs.lstatSync(target).isFile() || fs.realpathSync(target) !== target) throw Error("g69_invalid_file");
    const bytes = fs.readFileSync(target);
    if (hash(bytes) === pin.after) continue;
    if (mode === "--check") throw Error("g69_dependency_not_patched");
    writes.push([target,transform(file,bytes)]);
  }
  for (const [target,result] of writes) fs.writeFileSync(target,result);
  if (mode === "--apply") apply(root,"--check");
}
module.exports={pins,transform};
if (require.main === module) apply(process.argv[3],process.argv[2]);
