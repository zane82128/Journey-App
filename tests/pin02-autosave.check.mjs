import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { initializeApp,deleteApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { chromium,expect } from '@playwright/test'
const base=process.env.WAREHOUSE_TEST_URL,port=Number(process.env.WAREHOUSE_FIRESTORE_PORT||8181)
if(!base||process.env.FIRESTORE_EMULATOR_HOST!==`127.0.0.1:${port}`)throw Error('isolated emulator only')
const app=initializeApp({projectId:'demo-warehouse'}),db=getFirestore(app),browser=await chromium.launch()
try {
 const page=await browser.newPage({viewport:{width:360,height:800},reducedMotion:'reduce'});await page.goto(base)
 const uid=await page.evaluate(async base=>{const {auth,authModule}=await(await import(base+'src/services/sharedItinerary.ts')).connection;if(!auth.emulatorConfig||auth.app.options.projectId!=='demo-warehouse')throw Error('demo only');const sub=crypto.randomUUID();await authModule.signInWithCredential(auth,authModule.GoogleAuthProvider.credential(JSON.stringify({sub,email:sub+'@example.com',email_verified:true,name:'Tester'})));return auth.currentUser.uid},base)
 const id=randomBytes(10).toString('hex'),ref=db.doc(`trips/${id}`),url='https://goo.gl/maps/abcde123',days=[{id:'d1',title:'Original',lodging:'',notes:'',stops:[{id:'s1',title:'Stop',time:'09:00',location:url,note:''}]}]
 await ref.set({owner:uid,title:'PIN-02 autosave',destination:'',startDate:'2027-01-01',sharing:'private',sharingVersion:2,revision:1,days,places:[]});await db.doc(`tripShareSettings/${id}`).set({viewLinkToken:null,editLinkToken:null,revision:1});await db.doc(`tripNicknames/${id}/users/${uid}`).set({nickname:'Tester'})
 const local=await page.evaluate(async ({base,url})=>{const m=await import(base+'src/features/trips/tripModels.ts');return [m.mapsLink(url),m.mapsLink('https://goo.gl/notmaps/abcde123')]},{base,url});assert.equal(local[0],url);assert.equal(local[1],'')
 let releaseParse,releaseCommit,parseSeen,commitSeen,calls=0;const parseGate=new Promise(r=>{releaseParse=r}),commitGate=new Promise(r=>{releaseCommit=r}),parseStarted=new Promise(r=>{parseSeen=r}),commitStarted=new Promise(r=>{commitSeen=r})
 await page.route('**/parse-places',async route=>{calls++;const [link]=JSON.parse(route.request().postDataJSON().text);assert.equal(link,url);parseSeen();await parseGate;try{await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({places:[{link,status:'place',title:'',address:'',pin:[21.05,105.9]}]})})}catch{}})
 await page.goto(base+'#trip/'+id);await page.getByRole('checkbox',{name:'\u986f\u793a\u4eca\u65e5\u8def\u7dda'}).check();await parseStarted
 await page.route(/\/v1\/projects\/demo-warehouse\/databases\/[^/]+\/documents:commit(?:\?|$)/,async route=>{commitSeen();await commitGate;await route.continue()},{times:1})
 await page.getByRole('button',{name:'\u7576\u65e5\u8a2d\u5b9a'}).click();const dialog=page.getByRole('dialog',{name:'\u7576\u65e5\u8a2d\u5b9a'});await dialog.getByLabel('\u7576\u65e5\u6a19\u984c').fill('Local edit');await dialog.getByRole('button',{name:'\u5b8c\u6210'}).click();await Promise.race([commitStarted,page.waitForTimeout(8000).then(()=>{throw Error('commit not intercepted')})])
 releaseParse();await page.waitForTimeout(5600);assert.equal((await ref.get()).data().revision,1);releaseCommit()
 await expect.poll(async()=>(await ref.get()).data().days[0].stops[0].mapPin?.lat,{timeout:20000}).toBe(21.05);const saved=(await ref.get()).data();assert.equal(saved.days[0].title,'Local edit');assert.equal(saved.days[0].stops[0].mapPin.sourceUrl,url);assert.equal(saved.revision,3);assert.equal(calls,1)
 console.log('PASS PIN-02 delayed parse across held autosave, legacy short link')
}finally{await browser.close();await deleteApp(app)}
