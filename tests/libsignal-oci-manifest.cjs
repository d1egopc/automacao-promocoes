'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const rows={};function walk(dir){for(const item of fs.readdirSync(dir,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){const file=path.join(dir,item.name),key=file.slice('/app/'.length);if(item.isSymbolicLink())rows[key]='link:'+fs.readlinkSync(file);else if(item.isDirectory())walk(file);else if(item.isFile())rows[key]=crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')}}walk('/app');console.log(JSON.stringify(rows));
