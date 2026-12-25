"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const cron=require("node-cron");
const uuid=require("uuid");

test("node-cron 3 keeps its scheduling API with the patched uuid v4 provider",()=>{
  const id=uuid.v4();
  assert.match(id,/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  assert.equal(cron.validate("*/5 * * * * *"),true);
  const task=cron.schedule("*/5 * * * * *",()=>{},{scheduled:false});
  assert.equal(typeof task.start,"function");
  assert.equal(typeof task.stop,"function");
  task.stop();
});
