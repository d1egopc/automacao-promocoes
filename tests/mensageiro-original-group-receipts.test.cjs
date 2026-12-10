const test=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
test('recibos de grupo entram na correlacao existente somente com entrega factual e socket atual',async()=>{
 const text=fs.readFileSync(path.join(__dirname,'../index.js'),'utf8');
 const at=text.indexOf('registrarListenerUnicoSocket({\n  sock, evento: "message-receipt.update"');a.ok(at>0);
 const end=text.indexOf('\n});',at)+4;let listener,current=true;const calls=[];
 vm.runInNewContext(text.slice(at,end),{registrarListenerUnicoSocket:x=>listener=x,sock:{},id:'session',socketGeracao:1,force:false,console,sessoes:{},socketEhAtual:()=>current,recuperarCreditosMensageiroOriginal:async()=>{},mensageiroOriginalCredits:{observe:async x=>calls.push(x)}});
 const key={fromMe:true,id:'MESSAGE_FIXTURE',remoteJid:'fixture@g.us'},receipt={userJid:'5511000000000@s.whatsapp.net',receiptTimestamp:100};
 await listener.handler([{key,receipt},{key:{...key,fromMe:false},receipt},{key:{...key,remoteJid:'user@s.whatsapp.net'},receipt},{key,receipt:{userJid:receipt.userJid}},{key,receipt:{...receipt,receiptTimestamp:-1}},{key,receipt:{...receipt,userJid:'bad'}}]);
 a.equal(calls.length,1);a.equal(calls[0].sessionId,'session');a.equal(calls[0].updates.length,1);a.equal(calls[0].updates[0].update.status,3);
 await listener.handler([{key,receipt:{userJid:'123456@lid',readTimestamp:101}}]);a.equal(calls[1].updates[0].update.status,4);
 current=false;await listener.handler([{key,receipt}]);a.equal(calls.length,2);
 current=true;calls.length=0;await listener.handler(Array.from({length:130},()=>({key,receipt})));a.deepEqual(calls.map(x=>x.updates.length),[64,64,2]);
});
