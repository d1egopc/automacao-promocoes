const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const v2=require('../ops/maintenance/audit-v2.cjs');
const {runHost,sanitizeLog,projectConfig}=require('../ops/maintenance/audit-host.cjs');
const {consume}=require('../ops/maintenance/audit-budget.cjs');
const from='2026-12-02T10:00:00Z',to='2026-12-02T11:00:00Z',now=Date.parse(to);
const cfg={workspaces:['alpha'],salt:'a'.repeat(64),platformRead:true,hostRead:true};
const parse=(action='jobs',workspace='alpha',limit='10',cursor)=>v2.parse([action,workspace,from,to,limit,...(cursor?[cursor]:[])],now);
test('closed grammar, dates, limits, identifiers and origin-wide scope are explicit',()=>{
 assert.equal(parse().version,2);
 for(const a of [['exec','alpha',from,to,'1'],['jobs','alpha;id',from,to,'1'],['jobs','alpha',from,to,'201'],['jobs','alpha',from,to,'1','1 OR true'],['trace','alpha',from,to,'1']])assert.throws(()=>v2.parse(a,now));
 assert.throws(()=>v2.parse(['jobs','alpha','2026-11-01T00:00:00Z',to,'1'],now));
});
test('workspace denial happens before opening a database connection',async()=>{
 let calls=0;await assert.rejects(v2.run({cfg,pool:{connect(){calls++;}},parsed:parse('jobs','beta')}),/workspace_denied/);
 await assert.rejects(v2.run({cfg,pool:{connect(){calls++;}},parsed:parse('jobs','platform')}),/workspace_denied/);assert.equal(calls,0);
});
test('read-only transaction, bounded SQL, cursor and specific reasons are preserved',async()=>{
 const calls=[];let released=false;
 const client={query:async(sql,values)=>{calls.push({sql,values});return {rows:sql.startsWith('WITH')?Array.from({length:11},(_,i)=>({job_id:String(20-i),reason:'mercadolivre_identidade_nao_confirmada',workspace_id:'alpha'})):[]};},release(){released=true;}};
 const result=await v2.run({cfg,pool:{connect:async()=>client},parsed:parse()});
 assert.equal(calls[0].sql,'BEGIN READ ONLY');assert.match(calls[1].sql,/2000ms/);assert.match(calls[2].sql,/j.cliente_id=\$1/);
 assert.deepEqual(calls[2].values,['alpha',from,to,11,null]);assert.equal(result.rows.length,10);assert.equal(result.nextCursor,'11');
 assert.equal(result.rows[0].reason,'mercadolivre_identidade_nao_confirmada');assert.notEqual(result.rows[0].workspace_id,'alpha');assert.ok(released);
});
test('timeouts and incompatible schema remain unavailable, never successful zeros',async()=>{
 for(const code of ['57014','42703','42501']){
  const calls=[];const client={query:async sql=>{calls.push(sql);if(sql.startsWith('WITH'))throw Object.assign(Error('password=do-not-reflect'),{code});return {rows:[]};},release(){}};
  await assert.rejects(v2.run({cfg,pool:{connect:async()=>client},parsed:parse()}),e=>!e.message.includes('password')&&e.maintenanceReason.startsWith('audit_'));
  assert.equal(calls.at(-1),'ROLLBACK');
 }
});
test('aggregates have no preliminary job limit, Work has no fixed marketplace/capability, ACK uses factual proof',()=>{
 assert.match(v2.sql.captures,/GROUP BY origin/);assert.match(v2.sql.reasons,/GROUP BY/);
 assert.doesNotMatch(v2.sql.reasons.split('SELECT CASE')[0],/LIMIT/);
 assert.doesNotMatch(v2.sql.work,/magalu_identity|capability\s*=/);assert.match(v2.sql.work,/l.evento_id=j.evento_id/);
 assert.match(v2.sql.acks,/d.workspace_id=q.workspace_id/);assert.match(v2.sql.acks,/confirmation_key/);assert.match(v2.sql.acks,/provider_message_id/);
});
test('host helper uses fixed Docker read commands and drops Env, mounts and raw log secrets',()=>{
 const policy={enabled:true,salt:cfg.salt,containers:['optimus-backend']};const seen=[];
 const invoke=(exe,args)=>{seen.push({exe,args});return {status:0,stdout:JSON.stringify([{State:{Status:'running',OOMKilled:false},RestartCount:0,Image:'sha256:'+'1'.repeat(64),Config:{Env:['PASSWORD=secret']},Mounts:['secret']}]),stderr:''};};
 const out=runHost(parse('health','platform'),policy,invoke);assert.equal(out.rows[0].status,'running');assert.doesNotMatch(JSON.stringify(out),/PASSWORD|secret|Mounts|Env/);
 assert.deepEqual(seen[0].args,['inspect','--type','container','optimus-backend']);assert.throws(()=>runHost({action:'exec'},policy,invoke));
 const logs=sanitizeLog('raw password=secret\n'+JSON.stringify({erroCodigo:'42702',erroMensagem:'password=secret',token:'secret',sql:'SELECT secret',ok:false,tempoMs:57}),cfg.salt);
 assert.equal(logs.rows[0].erroCodigo,'42702');assert.doesNotMatch(JSON.stringify(logs),/password|secret|SELECT/);assert.equal(logs.omitted,1);
});
test('persistent query budget is 12 per minute and does not require a root action to refill',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'audit-budget-'));
 try{for(let i=0;i<12;i++)consume(dir,100000);assert.throws(()=>consume(dir,100000),/audit_rate_limited/);consume(dir,161000);}finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('operational configuration projects only nominated fields and matching context',()=>{
 const out=projectConfig({monitoramentoAtivo:true,token:'secret',config:{password:'secret'},sessoesWhatsappMonitoradas:[{sessaoId:'private-session',gruposMonitorados:[{remoteJid:'123@g.us',nome:'Pesca e Camping'}]}],entries:{a:{context:{clientId:'beta',workspaceId:'beta'},chatId:'private-other',enabled:true}}},'alpha',cfg.salt);
 assert.equal(out.groups.length,1);assert.equal(out.groups[0].label,'Pesca e Camping');
 assert.doesNotMatch(JSON.stringify(out),/private-session|123@g.us|private-other|token|password|secret/);
 assert.equal(projectConfig({},'alpha',cfg.salt).destinationsAvailable,false);
 assert.equal(v2.label('Contato 11999999999'), 'Contato [id]');assert.equal(v2.label('token secret'),null);
});
test('installed publication helper and deployment request branch remain byte-identical',()=>{
 const root=path.resolve(__dirname,'..');const candidate=fs.readFileSync(path.join(root,'ops/maintenance/entry.cjs'),'utf8');
 const baseline=fs.readFileSync(path.join(root,'tests/fixtures/maintenance-installed-entry.cjs.txt'),'utf8');
 const publish=s=>s.slice(s.indexOf('function publishClient('),s.indexOf('async function main('));assert.equal(publish(candidate),publish(baseline));
 const deploy=s=>s.slice(s.indexOf('  if (profile === "deploy")'),s.indexOf('  const [action, workspace'));
 assert.equal(deploy(candidate).split('  if (profile === "audit"')[0],deploy(baseline));
});
