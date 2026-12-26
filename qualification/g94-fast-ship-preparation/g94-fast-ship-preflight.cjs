'use strict';
// Read-only preparation. This tool never grants deployment/deletion authority.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const profile = require('./g94-fast-ship-profile.json');

function checkSource(root) {
  const git = args => execFileSync('git', ['-C', root, ...args], {encoding:'utf8',maxBuffer:8*1024*1024}).trim();
  const sha = git(['rev-parse','HEAD']);
  const tree = git(['rev-parse','HEAD^{tree}']);
  const dirty = git(['status','--porcelain=v1','--untracked-files=all']);
  return {ok:sha===profile.candidate.sha && tree===profile.candidate.tree && !dirty,
    sha,tree,clean:!dirty};
}

function checkEnvironment(env) {
  const violations = [];
  for (const [key,want] of Object.entries(profile.disabledEnvironment)) {
    const got = String(env[key] || '').trim().toLowerCase();
    const allowed = want === 'false' ? ['', 'false', '0', 'off', 'no'] :
      want === 'validate' ? ['', 'validate'] : [''];
    if (!allowed.includes(got)) violations.push(key);
  }
  // Unknown release/execute switches must not silently authorize a new lane.
  for (const [key,val] of Object.entries(env)) {
    if (key.startsWith('OPTIMUS_AUTO_CLEAN_') &&
        /(?:RELEASE|EXECUTE|PHYSICAL|RECURRING_MODE)/.test(key) &&
        !Object.hasOwn(profile.disabledEnvironment,key) &&
        !['','false','0','off','no','validate'].includes(String(val).trim().toLowerCase()))
      violations.push(key);
  }
  return {ok:violations.length===0, violations:[...new Set(violations)].sort()};
}

function inspectContainer(name) {
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(name)) throw new Error('invalid_container_name');
  const raw = execFileSync('docker',['inspect','--type','container',name],
    {encoding:'utf8',maxBuffer:4*1024*1024});
  const [c] = JSON.parse(raw);
  const env = Object.fromEntries((c.Config?.Env||[]).map(v=>{
    const i=v.indexOf('='); return [v.slice(0,i),v.slice(i+1)];
  }));
  return {containerId:c.Id,imageId:c.Image,running:c.State?.Running===true,
    health:c.State?.Health?.Status||'unavailable',restarts:c.RestartCount,
    oom:c.State?.OOMKilled===true,deletionAuthorization:checkEnvironment(env)};
}

function main(args) {
  const root = args[0];
  if (!root || args.length>2) throw new Error('usage: node g94-fast-ship-preflight.cjs EXACT_CANDIDATE_CHECKOUT [BACKEND_CONTAINER]');
  const result = {phase:'READ_ONLY_PREPARATION',productionReady:false,
    source:checkSource(path.resolve(root)),requiredEvidence:profile.requiredEvidence};
  if (args[1]) result.backend = inspectContainer(args[1]);
  else result.backend = {verified:false,reason:'authenticated_vps_container_not_inspected'};
  console.log(JSON.stringify(result,null,2));
  // Even valid source and disabled flags do not qualify protected controls/rollback.
  process.exitCode = 2;
}
if (require.main === module) {
  try {main(process.argv.slice(2));}
  catch {console.error(JSON.stringify({phase:'READ_ONLY_PREPARATION',productionReady:false,error:'preflight_unavailable_or_failed'}));process.exitCode=2;}
}
module.exports = {checkSource,checkEnvironment,inspectContainer};
