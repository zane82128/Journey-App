// Starts dedicated Firestore and Vite processes; the existing Auth emulator is required.
import { spawn } from 'node:child_process'
import { access } from 'node:fs/promises'
import { createConnection } from 'node:net'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const port=Number(process.env.WAREHOUSE_FIRESTORE_PORT || 8181)
const webPort=Number(process.env.WAREHOUSE_VITE_PORT || 51981)
const wsPort=Number(process.env.WAREHOUSE_WEBSOCKET_PORT || 9251)
const java=process.env.WAREHOUSE_JAVA || path.join(process.env.LOCALAPPDATA || '', 'Temp/joural-cover-test-java/runtime/zulu21.44.17-ca-jre21.0.8-win_x64/bin/java.exe')
const jar=process.env.WAREHOUSE_FIRESTORE_JAR || path.join(process.env.USERPROFILE || '', '.cache/firebase/emulators/cloud-firestore-emulator-v1.22.0.jar')
const probe=port=>new Promise(resolve=>{ const socket=createConnection({host:'127.0.0.1',port}); socket.once('connect',()=>{socket.destroy();resolve(true)}); socket.once('error',()=>resolve(false)) })
async function ready(port,child) {
 for(let i=0;i<80;i++){ if(child.exitCode!==null) throw Error(`Process exited before port ${port} was ready`); if(await probe(port)) return; await delay(250) }
 throw Error(`Timed out waiting for port ${port}`)
}
for(const p of [port,webPort,wsPort]) if(await probe(p)) throw Error(`Port ${p} is occupied; no process was stopped. Set WAREHOUSE_FIRESTORE_PORT, WAREHOUSE_VITE_PORT and WAREHOUSE_WEBSOCKET_PORT to free ports.`)
if(!await probe(9099)) throw Error('Start the local Firebase Auth emulator on 127.0.0.1:9099 first.')
await access(java); await access(jar)
const processes=[]
function start(command,args,env) {
 const child=spawn(command,args,{env,stdio:['ignore','pipe','pipe'],windowsHide:true})
 child.stdout.on('data',chunk=>process.stdout.write(chunk)); child.stderr.on('data',chunk=>process.stderr.write(chunk))
 processes.push(child); return child
}
try {
 const firestore=start(java,['-Duser.language=en','-jar',jar,'--host','127.0.0.1','--port',String(port),'--websocket_port',String(wsPort),'--project_id','demo-warehouse','--rules',path.resolve('firestore.rules'),'--single_project_mode','true'],process.env)
 await ready(port,firestore)
 const vite=start(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port',String(webPort),'--strictPort'],{...process.env,VITE_FIREBASE_PROJECT_ID:'demo-warehouse',VITE_FIREBASE_API_KEY:'demo-key',VITE_FIREBASE_APP_ID:'demo-app',VITE_FIREBASE_EMULATORS:'true',VITE_FIRESTORE_EMULATOR_PORT:String(port),VITE_AUTH_EMULATOR_PORT:'9099'})
 await ready(webPort,vite)
 const test=start(process.execPath,[process.env.WAREHOUSE_TEST_SCRIPT || 'tests/warehouse-votes.check.mjs'],{...process.env,FIRESTORE_EMULATOR_HOST:`127.0.0.1:${port}`,FIREBASE_AUTH_EMULATOR_HOST:'127.0.0.1:9099',WAREHOUSE_FIRESTORE_PORT:String(port),WAREHOUSE_TEST_URL:`http://127.0.0.1:${webPort}/`})
 const code=await new Promise((resolve,reject)=>{test.once('error',reject);test.once('exit',resolve)})
 if(code!==0) process.exitCode=1
} finally {
 for(const child of processes.reverse()) if(child.exitCode===null) child.kill()
}
