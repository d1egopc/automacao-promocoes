'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'universal-demand-modes-'));
process.env.DATA_DIR=temp;
const {createTeleradarJsonStore}=require('../modules/teleradar/checkpoint.repository');
const {createOperationalConfigRepository}=require('../modules/teleradar/operational-config.repository');
const {readOriginModes}=require('../modules/solenoide/universal-demand');
const {writeClienteJson,readClienteJson}=require('../utils/storage');
const context={clientId:'admin',workspaceId:'admin',scope:'admin_master',feature:'teleradar',accountIdInterno:'admin-master-teleradar'};
test('existing per-source repositories persist independently; reread after repository recreation',async()=>{
 const tele=()=>createOperationalConfigRepository({store:createTeleradarJsonStore(),context});
 const cfg={monitoramentoAtivo:true,solenoideAuto:true,horarioInicio:'08:00',horarioFim:'23:00'};
 await tele().setConfig(cfg);writeClienteJson('admin','radar-config.json',{monitoramentoAtivo:true,solenoideAuto:false});
 const modes=()=>readOriginModes({radar:()=>readClienteJson('admin','radar-config.json',{}),teleradar:()=>tele().get()});
 assert.deepEqual(await modes(),{radar:false,teleradar:true});
 await tele().setSchedule({horarioInicio:'09:00',horarioFim:'22:00'});assert.equal((await tele().get()).solenoideAuto,true);
 writeClienteJson('admin','radar-config.json',{monitoramentoAtivo:true,solenoideAuto:true});await tele().setConfig({...cfg,solenoideAuto:false});
 assert.deepEqual(await modes(),{radar:true,teleradar:false});
 assert.equal((await tele().get()).horarioInicio,'08:00');assert.equal(readClienteJson('admin','radar-config.json',{}).solenoideAuto,true);
 // This fixture contains no account session and the config read does not
 // instantiate a Telegram account, listener, adapter or external connection.
 assert.ok(fs.readdirSync(path.join(temp,'clientes','admin')).some(f=>f==='teleradar-operational-config.json'));
});
