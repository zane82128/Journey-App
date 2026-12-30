import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { initializeApp as adminApp, deleteApp as deleteAdminApp } from 'firebase-admin/app'
import { getFirestore as adminFirestore } from 'firebase-admin/firestore'
import { initializeApp, deleteApp } from 'firebase/app'
import { connectAuthEmulator, getAuth, GoogleAuthProvider, signInWithCredential } from 'firebase/auth'
import { connectFirestoreEmulator, getFirestore, doc, collection, getDocFromServer, getDocsFromServer, setDoc, deleteDoc, serverTimestamp } from 'firebase/firestore'
import { chromium, expect } from '@playwright/test'

const firestorePort=Number(process.env.WAREHOUSE_FIRESTORE_PORT || 8181)
const base=process.env.WAREHOUSE_TEST_URL || 'http://127.0.0.1:51981/'
if (process.env.FIRESTORE_EMULATOR_HOST !== `127.0.0.1:${firestorePort}` || process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9099') throw Error('isolated emulator only')
const projectId='demo-warehouse'
const admin=adminApp({projectId}), dbAdmin=adminFirestore(admin), apps=[]
async function account(name, signed=true) {
 const sub=randomBytes(12).toString('hex'), app=initializeApp({projectId,apiKey:'demo-key'},sub); apps.push(app)
 const auth=getAuth(app); connectAuthEmulator(auth,'http://127.0.0.1:9099',{disableWarnings:true})
 const db=getFirestore(app); connectFirestoreEmulator(db,'127.0.0.1',firestorePort)
 if(signed) await signInWithCredential(auth,GoogleAuthProvider.credential(JSON.stringify({sub,email:sub+'@example.com',email_verified:true,name})))
 return {auth,db,sub,name,uid:auth.currentUser?.uid}
}
const owner=await account('Owner'), editor=await account('Editor'), editor2=await account('Editor Two'), noName=await account(''), viewer=await account('Viewer'), outsider=await account('Link Viewer'), guest=await account('Guest',false)
const id=randomBytes(10).toString('hex'), token=randomBytes(32).toString('base64url')
const places=[{id:'alpha',name:'阿店',category:'restaurant',warehouseAddedAt:'2026-12-28T00:00:00.000Z'}, {id:'beta',name:'波店',category:'other',warehouseAddedAt:'2026-12-29T00:00:00.000Z'}, {id:'gamma',name:'',category:'other'}].map(p=>({address:'',mapUrl:'',imageUrl:'',photoSource:'',...p}))
const days=[{id:'day',title:'',lodging:'',notes:'',stops:[]}]
const trip={owner:owner.uid,title:'Vote fixture',destination:'',startDate:'',sharing:'private',sharingVersion:2,revision:1,days,places}
const root=dbAdmin.doc(`trips/${id}`), settings=dbAdmin.doc(`tripShareSettings/${id}`)
const ref=(actor,place,uid=actor.uid)=>doc(actor.db,'tripWarehouseVotes',id,'entries',`${place}_${uid}`)
const payload=(actor,place,choice)=>({placeId:place,placeIndex:places.findIndex(item=>item.id===place),uid:actor.uid,name:actor.name||'旅伴',choice,updatedAt:serverTimestamp()})
const denied=p=>assert.rejects(p,{code:'permission-denied'})
let browser
try {
 await root.set(trip)
 await settings.set({viewLinkToken:token,editLinkToken:'unused',revision:1})
 await dbAdmin.doc(`tripViewLinks/${token}`).set({tripId:id,title:trip.title,destination:'',startDate:'',days,places,sourceRevision:1})
 for (const actor of [editor,editor2,noName,viewer]) await dbAdmin.doc(`tripMembers/${id}_${actor.uid}`).set({tripId:id,uid:actor.uid,role:actor===viewer?'view':'edit',name:actor.name,photo:''})
 for (const actor of [owner,editor,editor2]) await dbAdmin.doc(`tripNicknames/${id}/users/${actor.uid}`).set({nickname:actor.name})
 await denied(getDocsFromServer(collection(guest.db,'tripWarehouseVotes',id,'entries')))
 await denied(getDocsFromServer(collection(outsider.db,'tripWarehouseVotes',id,'entries')))
 await denied(setDoc(doc(outsider.db,'tripWarehouseReaders',id,'users',outsider.uid),{token:'wrong'}))
 await setDoc(doc(outsider.db,'tripWarehouseReaders',id,'users',outsider.uid),{token})
 await Promise.all([setDoc(ref(editor,'alpha'),payload(editor,'alpha','want')),setDoc(ref(editor2,'alpha'),payload(editor2,'alpha','want'))])
 assert.equal((await getDocsFromServer(collection(outsider.db,'tripWarehouseVotes',id,'entries'))).size,2)
 assert.equal((await getDocsFromServer(collection(viewer.db,'tripWarehouseVotes',id,'entries'))).size,2)
 await denied(setDoc(ref(viewer,'alpha'),payload(viewer,'alpha','want')))
 await denied(setDoc(ref(outsider,'alpha'),payload(outsider,'alpha','want')))
 await denied(setDoc(ref(owner,'alpha',editor.uid),payload(owner,'alpha','no')))
 await denied(deleteDoc(ref(editor,'alpha',editor2.uid)))
 await denied(setDoc(ref(editor,'alpha'),{...payload(editor,'alpha','maybe')}))
 await denied(setDoc(ref(editor,'missing'),{...payload(editor,'missing','want'),placeIndex:0}))
 await denied(setDoc(ref(editor,'beta'),{...payload(editor,'beta','want'),placeIndex:0}))
 await denied(setDoc(ref(noName,'beta'),payload(noName,'beta','neutral')))
 const nicknameRef=dbAdmin.doc(`tripNicknames/${id}/users/${noName.uid}`)
 await nicknameRef.set({nickname:''})
 await denied(setDoc(ref(noName,'beta'),payload(noName,'beta','neutral')))
 await nicknameRef.set({nickname:'   '})
 await denied(setDoc(ref(noName,'beta'),payload(noName,'beta','neutral')))
 await nicknameRef.set({nickname:'旅伴甲'})
 await denied(setDoc(ref(noName,'beta'),{...payload(noName,'beta','want'),name:noName.sub+'@example.com'}))
 await setDoc(ref(noName,'beta'),payload(noName,'beta','neutral'))
 assert.equal((await getDocFromServer(ref(noName,'beta'))).data().name,'旅伴')
 await nicknameRef.set({nickname:''})
 await denied(setDoc(ref(noName,'beta'),payload(noName,'beta','want')))
 await deleteDoc(ref(noName,'beta'))
 await nicknameRef.set({nickname:'旅伴甲'})
 await setDoc(ref(editor2,'beta'),payload(editor2,'beta','no'))
 await root.update({places:places.filter(place=>place.id!=='beta')})
 await denied(setDoc(ref(editor2,'beta'),payload(editor2,'beta','want')))
 await deleteDoc(ref(editor2,'beta'))
 await root.update({places})
 await setDoc(ref(editor,'alpha'),payload(editor,'alpha','no'))
 await deleteDoc(ref(editor,'alpha'))
 await setDoc(ref(editor,'alpha'),payload(editor,'alpha','want'))
 await dbAdmin.doc(`tripMembers/${id}_${editor.uid}`).update({role:'view'})
 await denied(setDoc(ref(editor,'alpha'),payload(editor,'alpha','no')))
 assert.equal((await getDocFromServer(ref(editor,'alpha'))).data().choice,'want')
 await dbAdmin.doc(`tripMembers/${id}_${editor.uid}`).delete()
 await denied(getDocFromServer(ref(editor,'alpha')))
 await dbAdmin.doc(`tripMembers/${id}_${editor.uid}`).set({tripId:id,uid:editor.uid,role:'edit',name:editor.name,photo:''})
 await settings.update({viewLinkToken:randomBytes(32).toString('base64url')})
 await denied(getDocsFromServer(collection(outsider.db,'tripWarehouseVotes',id,'entries')))
 await settings.update({viewLinkToken:token})
 const projection=(await getDocFromServer(doc(guest.db,'tripViewLinks',token))).data()
 assert.ok(!JSON.stringify(projection).includes(editor.uid))
 browser=await chromium.launch()
 const noNamePage=await browser.newPage()
 await noNamePage.goto(base)
 await noNamePage.evaluate(async ({base,sub,id,uid})=>{
  const {auth,authModule}=await (await import(base+'src/services/sharedItinerary.ts')).connection
  await authModule.signInWithCredential(auth,authModule.GoogleAuthProvider.credential(JSON.stringify({sub,email:sub+'@example.com',email_verified:true})))
  await (await import(base+'src/features/guide/warehouseVotes.ts')).toggleWarehouseVote({tripId:id,uid,canVote:true},'beta','neutral')
 },{base,sub:noName.sub,id,uid:noName.uid})
 assert.equal((await getDocFromServer(ref(noName,'beta'))).data().name,'旅伴')
 await deleteDoc(ref(noName,'beta'))
 await noNamePage.close()
 const page=await browser.newPage({viewport:{width:390,height:844}})
 page.on('console',message=>{ if(message.type()==='error') console.error('BROWSER:',message.text()) })
 page.on('pageerror',error=>console.error('PAGE:',error.message))
 await page.goto(base)
 await page.evaluate(async ({base,firestorePort})=>{
  const {auth,db}=await (await import(base+'src/services/sharedItinerary.ts')).connection
  if(auth.app.options.projectId!=='demo-warehouse' || !auth.emulatorConfig || db._databaseId.projectId!=='demo-warehouse' || db._settings.host!==`127.0.0.1:${firestorePort}`) throw Error('Vite is not connected to the isolated warehouse emulators')
 },{base,firestorePort})
 const ordered=await page.evaluate(async base=>{
  const {sortWarehouse}=await import(base+'src/features/guide/warehouseVotes.ts')
  const places=[{id:'a',name:'',warehouseAddedAt:'2026-01-01'}, {id:'b',name:'乙',warehouseAddedAt:'2026-01-03'}, {id:'c',name:'甲',warehouseAddedAt:'2026-01-02'}, {id:'d',name:''}]
  const votes=[{placeId:'a',choice:'want'}, {placeId:'b',choice:'want'}, {placeId:'c',choice:'want'}, {placeId:'b',choice:'no'}]
  return {want:sortWarehouse(places,votes,'want').map(p=>p.id),newest:sortWarehouse(places,votes,'newest').map(p=>p.id),name:sortWarehouse(places,votes,'name').map(p=>p.id)}
 },base)
 assert.deepEqual(ordered.want,['c','a','b','d'])
 assert.deepEqual(ordered.newest,['b','c','a','d'])
 assert.deepEqual(ordered.name.slice(-2),['a','d'])
 await page.evaluate(async ({base,sub,name})=>{
  const {auth,authModule}=await (await import(base+'src/services/sharedItinerary.ts')).connection
  await authModule.signInWithCredential(auth,authModule.GoogleAuthProvider.credential(JSON.stringify({sub,email:sub+'@example.com',email_verified:true,name})))
 },{base,sub:owner.sub,name:owner.name})
 await page.goto(base+'#trip/'+id)
 await page.getByRole('button',{name:'旅程背景資料'}).click()
 await expect.poll(async()=>page.evaluate(async ({base,id})=>{
  const {firestore,db}=await (await import(base+'src/services/sharedItinerary.ts')).connection
  return (await firestore.getDocsFromServer(firestore.collection(db,'tripWarehouseVotes',id,'entries'))).size
 },{base,id}),{timeout:15000}).toBe(2)
 const alpha=page.locator('#trip-guide-place-alpha')
 const votes=alpha.getByLabel('投票：阿店')
 await expect(votes.getByRole('button',{name:'想去 2',exact:true})).toBeEnabled({timeout:15000})
 await votes.getByRole('button',{name:'想去 2',exact:true}).click()
 await expect(votes.getByText('大家想去')).toBeVisible()
 await votes.getByRole('button',{name:'普通 0',exact:true}).click()
 await expect(votes.getByRole('button',{name:'普通 1',exact:true})).toHaveAttribute('aria-pressed','true')
 await votes.getByRole('button',{name:'普通 1',exact:true}).click()
 await expect(votes.getByRole('button',{name:'普通 0',exact:true})).toBeEnabled()
 await votes.getByRole('button',{name:'想去 2',exact:true}).click()
 await expect(votes.getByText('大家想去')).toBeVisible()
 const sort=page.getByRole('group',{name:'倉庫排序'})
 await sort.getByRole('button',{name:'最多人想去'}).click()
 assert.equal(await page.locator('.trip-guide-card').first().getAttribute('id'),'trip-guide-place-alpha')
 await sort.getByRole('button',{name:'名稱 A→Z'}).click()
 assert.equal(await page.locator('.trip-guide-card').last().getAttribute('id'),'trip-guide-place-gamma')
 await page.getByRole('button',{name:'整頁匯出',exact:true}).click()
 const text=await page.getByLabel('匯出內容').inputValue()
 assert.match(text,/想去 3 票/); assert.match(text,/Owner/); assert.match(text,/Editor Two/)
 await page.getByRole('searchbox',{name:'搜尋地點'}).fill('波')
 assert.equal(await page.locator('.trip-guide-card').count(),1)
 assert.equal(await page.locator('.trip-guide-card').first().getAttribute('id'),'trip-guide-place-beta')
 await page.getByRole('searchbox',{name:'搜尋地點'}).fill('')
 for(const viewport of [{width:360,height:800},{width:390,height:844}]) { await page.setViewportSize(viewport); assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)) }
 const anonymous=await browser.newPage({viewport:{width:390,height:844}})
 await anonymous.goto(`${base}?trip=${id}&view=${token}`)
 await anonymous.getByRole('button',{name:'旅程背景資料'}).click()
 await expect(anonymous.locator('.warehouse-votes')).toHaveCount(0)
 await anonymous.getByRole('button',{name:'整頁匯出',exact:true}).click()
 const anonymousText=await anonymous.getByLabel('匯出內容').inputValue()
 assert.doesNotMatch(anonymousText,/Owner|Editor Two|想去 3 票/)
 await anonymous.close()
 const linkViewer=await browser.newPage({viewport:{width:360,height:800}})
 await linkViewer.goto(base)
 await linkViewer.evaluate(async ({base,sub,name})=>{
  const {auth,authModule}=await (await import(base+'src/services/sharedItinerary.ts')).connection
  await authModule.signInWithCredential(auth,authModule.GoogleAuthProvider.credential(JSON.stringify({sub,email:sub+'@example.com',email_verified:true,name})))
 },{base,sub:outsider.sub,name:outsider.name})
 await linkViewer.goto(`${base}?trip=${id}&view=${token}`)
 await linkViewer.getByRole('button',{name:'旅程背景資料'}).click()
 const viewerVotes=linkViewer.locator('#trip-guide-place-alpha').getByLabel('投票：阿店')
 await expect(viewerVotes.getByRole('button',{name:'想去 3',exact:true})).toBeDisabled()
 await linkViewer.getByRole('button',{name:'整頁匯出',exact:true}).click()
 assert.match(await linkViewer.getByLabel('匯出內容').inputValue(),/Owner/)
 const disable=dbAdmin.batch()
 disable.update(settings,{viewLinkToken:null})
 disable.delete(dbAdmin.doc(`tripViewLinks/${token}`))
 await disable.commit()
 await expect(linkViewer.locator('.warehouse-votes')).toHaveCount(0,{timeout:10000})
 await denied(getDocsFromServer(collection(outsider.db,'tripWarehouseVotes',id,'entries')))
 await linkViewer.close()
 console.log('PASS warehouse vote rules, role transitions, concurrent votes, sorting, export and mobile')
} finally {
 if(browser) await browser.close()
 await Promise.all(apps.map(deleteApp)); await deleteAdminApp(admin)
}
