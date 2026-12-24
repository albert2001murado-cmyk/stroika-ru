// Offline integration checks. Use only a temporary in-memory database.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");
const { PGlite } = require("@electric-sql/pglite");

const sql = new PGlite();
const src = path.resolve(__dirname, "../src");
const load = Module._load;
let db;
const admin = {
  async getUserByPhoneNumber(){ throw Object.assign(new Error("not found"), {code:"auth/user-not-found"}); },
  async getUser(uid) { return {uid, customClaims: { moderator: ["staff","inactiveStaff"].includes(uid) }}; },
  async verifyIdToken(uid) { return {uid, auth_time: 100, moderator: ["staff", "inactiveStaff"].includes(uid)}; },
};
Module._load = function(request,parent,isMain) {
  if (parent?.filename.startsWith(src + path.sep)) {
    if (request === "./firebase-admin" || request === "@/lib/firebase-admin")
      return { getRawAdminAuth: () => admin, getAdminAuth: () => admin, getAdminDb: () => db };
    if (request === "server-only") return {};
  }
  return load.call(this, request.startsWith("@/") ? path.join(src,request.slice(2)) : request, parent, isMain);
};
require.extensions[".ts"] = (mod,file) => mod._compile(ts.transpileModule(fs.readFileSync(file,"utf8"),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}
}).outputText,file);
const { PostgresFirestore } = require("../src/lib/database/postgres");
const { Timestamp } = require("../src/lib/database/admin-values");
const { encode } = require("../src/lib/database/value");
const query = (s,args) => sql.query(s,args);
const get = async key => (await db.doc(key).get()).data();
const set = (key,data) => db.doc(key).set(data);
before(async () => {
  process.env.STROVA_DATABASE_BACKEND = "postgres";
  delete process.env.STROVA_DATABASE_URL;
  const schema=fs.readFileSync(path.join(__dirname,"postgres/schema.sql"),"utf8");
  await sql.exec(schema.slice(0,schema.indexOf("ALTER TABLE strova_data.documents ENABLE")).replace(/^REVOKE .*$/gm,""));
  // PGlite has one connection. Serialize independent transactions in this fixture.
  let previous = Promise.resolve();
  global.strovaPg = {query,async connect(){
    let release;
    const wait = previous;
    previous = new Promise(resolve => { release = resolve; });
    await wait;
    return {query,release};
  }};
  db = new PostgresFirestore();
  await set("identityGuards/phones",{ready:true,version:1});
  Date.now = () => now;
  Timestamp.now = () => Timestamp.fromMillis(now);
  global.fetch = async (url, opts) => {
    assert.equal(url,"https://exp.host/--/api/v2/push/send");
    if (offline) throw Error("offline");
    const messages = JSON.parse(opts.body);
    pushes.push(...messages);
    return Response.json({data:messages.map(() => ({status:"ok"}))});
  };
});
const clock = Date.now, timestamp = Timestamp.now, network = global.fetch;
const base = Date.UTC(2026, 11, 24, 9);
let now=base, offline=false;
const pushes=[];
after(async()=>{ Date.now=clock; Timestamp.now=timestamp; global.fetch=network; await sql.close(); });

const { individualNameFields, individualNameError, individualProfileError } = require("../src/lib/individual-name");
const { saveIndividualProfile } = require("../src/lib/individual-registration-server");
const { verificationFormError } = require("../src/lib/accountVerification");
const { DocumentPolicy } = require("../src/lib/database/policy");
const { runListingExpiryBatch } = require("../src/lib/listing-expiry-server");
const { runNotificationPushBatch } = require("../src/lib/notification-push-server");
const { renewOwnedPublication } = require("../src/lib/publication-renewal-server");
const { publicationExpiryMillis, listingReminderDay, oneCalendarMonthAfter, REMINDER_DAY_MS:day } = require("../src/lib/publication-lifetime");
const { getDefaultCatalogPath } = require("../src/data/catalogForm");
const { saveAppNotificationPreferences } = require("../src/lib/app-notifications-server");
const { createPublication } = require("../src/lib/publication-create-server");
const { runEngagementJob } = require("../src/lib/engagement-server");
const stamp = x => Timestamp.fromMillis(x);
const docs = async path => (await db.collection(path).get()).docs.map(doc=>({...doc.data(),id:doc.id}));
const inbox = uid => docs("users/"+uid+"/notifications");
const person = { ...individualNameFields("Антон Кузнецов"), accountType:"individual", moderationStatus:"active",phone:"+79000000011",createdAt:stamp(base-day) };
async function profile(uid, push = false) {
  await set("users/"+uid,person);
  if(push) await saveAppNotificationPreferences(uid,{source:"mobile",action:"register",token:"ExpoPushToken["+uid+"]",platform:"ios"});
}
function ad(uid,end,extra={}) {
  return {...getDefaultCatalogPath(), title:"Работа "+uid,description:"Монтаж и обслуживание оборудования",city:"Нижний Новгород",
    authorId:uid, createdAt:stamp(end-30*day),publicationTermDays:30,expiresAt:stamp(end),
    status:"active",moderationStatus:"approved",renewalCount:0,...extra};
}
async function patch(uid, fields) {
  return db.runTransaction(async tx => {
    const policy = new DocumentPolicy(tx.db,{uid,auth_time:100});
    await policy.initialize();
    await tx.db.commit([{kind:"set",path:"users/"+uid,value:encode(fields),merge:true}],[],
      (_db,m,a,b,c) => policy.write(m,a,b,c));
  });
}
const renew = (id,uid,end) => renewOwnedPublication({uid,authTime:100,kind:"listing",publicationId:id,expectedExpiresAt:end});
const scan = async (size=2) => {
  const result=await runListingExpiryBatch(size);
  assert.equal(result.failures,0);
  return result.notified;
};

test("Cyrillic names, including uncommon and short names, and canonical case",()=>{
  for (const name of ["Иван Петров","Ян Ли","Ёлкин Семён","Альберт Мурадов","Анна Смирнова","Ашот Мкртчян","Ольга Щербакова","Ғалым Беков","  анна   СЕМЁНОВА "]) assert.equal(individualNameError(name),"",name);
  assert.equal(individualNameFields("  анна   СЕМЁНОВА ").displayName,"Анна Семёнова");
  assert.equal(individualProfileError({accountType:"ooo",displayName:"ООО Ремонт 24"}),"");
  assert.equal(individualProfileError({accountType:"ip",displayName:"ИП Иванов И.И."}),"");
});
test("missing parts, mixed scripts, digits, symbols, nickname phrases and keyboard junk",()=>{
  for (const name of ["",null,17,{}, "А Петров", "Петров", "Иван Петрович Петров","Ivan Petrov","Ивaн Петров","Иван Петров1", "Иван_Петров","Анна-Мария Иванова","Иван Петров!", "Саня 🏗","Привет Мир","Имя Фамилия","Ви Бест","Супер Мастер","Чёрный Волк","Фыва Олдж","Йцукен Иванов","Аааа Бббб", "Клмпт Пртдж","Иван\u200b Петров","Иван\nПетров","Макс\tСмирнов"]) assert.ok(individualNameError(name),String(name));
  const form={accountType:"individual",patronymic:"",firstName:"Иван",lastName:"Petrov",attachments:[],birthYear:"1990"};
  assert.match(verificationFormError(form),/кириллицей/);
});
test("registration checks name before claiming phone; phone-only edits preserve the existing profile",async()=>{
  const user={uid:"signup",email:"user@example.test",displayName:"Existing Nick"},phone="+79000000010";
  for(const displayName of [undefined,"test","Макс", "Иван Петров24"]) await assert.rejects(saveIndividualProfile(db,admin,user,{phone,displayName}),{code:"registration/invalid-name"});
  await assert.rejects(saveIndividualProfile(db,admin,user,{phone},true),{code:"registration/missing-profile"});
  assert.equal(await get("phoneClaims/"+phone),undefined);
  await saveIndividualProfile(db,admin,user,{phone,displayName:"анна  иванова",city:"Москва"});
  const data = await get("users/signup");
  assert.equal(data.displayName,"Анна Иванова"); assert.equal(data.lastName,"Иванова");
  await saveIndividualProfile(db,admin,user,{phone},true);
  assert.equal((await get("users/signup")).displayName,data.displayName);
});
test("database profile API validates all changed aliases, preserves unrelated fields and type",async()=>{
  await profile("person");
  for (const fields of [{displayName:"nickname"},{name:"fake"}, {firstName:"Иван1"}, {displayName:"Иван Петров",lastName:"Bad"}, {accountType:"ip",displayName:"bad"}])
    await assert.rejects(patch("person",fields));
  await patch("person",{displayName:"артём  кравцов"});
  const saved=await get("users/person");
  assert.equal(saved.displayName,"Артём Кравцов"); assert.equal(saved.name,saved.displayName); assert.equal(saved.firstName,"Артём"); assert.equal(saved.lastName,"Кравцов");
  await set("users/legacy",{...person,displayName:"ник"});
  await patch("legacy",{city:"Сочи"});
  assert.equal((await get("users/legacy")).city,"Сочи");
  await set("users/firm",{...person,displayName:"ООО 77",accountType:"ooo"});
  assert.equal(individualProfileError({accountType:"company",displayName:"ООО 77"}),"");
  await patch("firm",{city:"Москва"});
  assert.equal((await get("users/firm")).displayName,"ООО 77");
});
test("old invalid names require correction before creating an ad",async()=>{
  const opts={kind:"request",requestId:"accountname12345678",publication:{...getDefaultCatalogPath(),title:"Работа по монтажу",city:"Москва",description:"Требуется установка оборудования в офисе"}};
  await assert.rejects(createPublication("legacy",opts),{code:"profile-name-required"});
  await patch("legacy",{displayName:"Пётр Ковалёв"});
  const {id} = await createPublication("legacy",opts);
  assert.equal((await get("customerRequests/"+id)).customerName,"Пётр Ковалёв");
});
test("exact rolling windows, month ends and non-public statuses",()=>{
  const listing=ad("one",base+3*day);
  for(const [offset,wanted] of [[-1,0],[0,3],[day-1,3],[day,2],[2*day,1],[3*day-1,1],[3*day,0]]) assert.equal(listingReminderDay(listing,base+offset),wanted);
  for(const extra of [{archived:true},{isDeleted:true},{hidden:true},{isActive:false},{moderationStatus:"pending"},{moderationStatus:"manual_review"},{moderationStatus:"blocked"},{moderationStatus:"rejected"},{status:"closed"}]) assert.equal(listingReminderDay({...listing,...extra},base),0);
  assert.equal(oneCalendarMonthAfter(Date.UTC(2027,0,31,9)),Date.UTC(2027,1,28,9));
  assert.equal(oneCalendarMonthAfter(Date.UTC(2028,0,31,9)),Date.UTC(2028,1,29,9));
});
test("3/2/1 days, pagination with equal timestamps, no duplicates after dismiss or overlapping runs",async()=>{
  now=base;
  for(const uid of ["web","device","blocked","hidden","gone","moderated","oldterm"]) await profile(uid,uid==="device");
  const end=now+3*day;
  await set("users/blocked",{...person,moderationStatus:"blocked"});
  await set("accountDeletionJobs/gone",{uid:"gone"});
  for(const uid of ["web","device","blocked","gone","moderated","hidden","oldterm"]) {
    const listing=ad(uid,end);
    if(uid==="oldterm") delete listing.expiresAt;
    if(uid==="hidden") listing.hidden=true;
    if(uid==="moderated") listing.moderationStatus="pending";
    await set("listings/"+uid,listing);
  }
  assert.equal(await scan(),3);
  assert.equal(pushes.length,1);
  assert.equal(pushes[0].data.recipientId,"device");
  assert.equal(pushes[0].data.url,"/profile?renew=device");
  assert.match(pushes[0].body,/Продлите/);
  const a=await inbox("web");
  assert.equal(a.length,1); assert.equal(a[0].type,"listing_expiry");
  await db.doc("users/web/notifications/"+a[0].id).delete();
  assert.equal(await scan(),0);
  assert.equal((await inbox("web")).length,0);
  for(const uid of ["blocked","gone","hidden","moderated"]) assert.equal((await inbox(uid)).length,0);
  now+=day;
  const counts=await Promise.all([scan(),scan()]);
  assert.equal(counts[0]+counts[1],3);
  now+=day;
  assert.equal(await scan(),3);
  assert.equal(pushes.length,3);
  assert.equal((await inbox("device")).length,3);
  now=end;
  assert.equal(await scan(),0);
  assert.equal(pushes.length,3);
});
test("early renewal keeps the remaining time, current visibility and slot, clears old alerts and prevents extra pushes",async()=>{
  now=base+5*day;
  const end=now+day*2;
  await profile("renew",true);
  await set("listings/renew",ad("renew",end));
  const count=pushes.length;
  assert.equal(await scan(),1);
  await assert.rejects(renew("renew","person",end),{status:403});
  const [a,b]=await Promise.all([renew("renew","renew",end),renew("renew","renew",end)]);
  assert.equal([a,b].filter(r=>r.alreadyRenewed).length,1);
  const updated=await get("listings/renew");
  assert.equal(updated.renewalCount,1);
  assert.equal(updated.moderationStatus,"approved");
  assert.equal(publicationExpiryMillis(updated),oneCalendarMonthAfter(end));
  assert.equal(publicationExpiryMillis({...ad("renew",end),...a}),oneCalendarMonthAfter(end));
  assert.equal((await inbox("renew")).length,0);
  await assert.rejects(renew("renew","renew",oneCalendarMonthAfter(end)),{status:409});
  now+=day;
  assert.equal(await scan(),0);
  assert.equal(pushes.length,count+1);
  now=end;
  assert.equal(await scan(),0);
  const legacyView=await get("listings/renew");
  assert.equal(legacyView.createdAt.toMillis(),end);
  assert.equal(legacyView.firstCreatedAt.toMillis(),end-30*day);
  assert.equal(legacyView.extendedFrom,undefined);
  assert.equal(legacyView.publicationTermDays,undefined);
  assert.equal(publicationExpiryMillis(legacyView),oneCalendarMonthAfter(end));
  assert.equal(legacyView.renewalCount,1);
  const next=oneCalendarMonthAfter(end);
  now=next-day;
  assert.equal(await scan(),1);
  assert.match((await inbox("renew"))[0].body,/уже использовано/);
  await assert.rejects(renew("renew","renew",next),{code:"renewal-used"});
});
test("only active owned listings within the window; expired republishing still requires moderation",async()=>{
  now=base+50*day;
  await profile("rules");
  for(const [id,delta,data] of [["far",4,{}],["private",1,{hidden:true}],["closed",1,{status:"closed"}],["pending",1,{moderationStatus:"pending"}]]){
    await set("listings/"+id,ad("rules",now+delta*day,data));
    await assert.rejects(renew(id,"rules",now+delta*day));
    await db.doc("listings/"+id).delete();
  }
  await set("listings/expired",ad("rules",now-1000));
  const result=await renew("expired","rules",now-1000);
  assert.equal(result.moderationStatus,"pending");
  assert.equal(result.expiresAt,oneCalendarMonthAfter(now));
});
test("quiet hours delay only the phone push; muted devices keep inbox entries",async()=>{
  now=base+61*day+12*3600_000; // 00:00 Moscow
  await profile("night",true); await profile("muted",true);
  await saveAppNotificationPreferences("muted",{source:"mobile",enabled:false});
  for(const uid of ["night","muted"]) await set("listings/"+uid,ad(uid,now+3*day));
  const count=pushes.length;
  await scan();
  assert.equal((await inbox("night")).length,1);
  assert.equal((await inbox("muted")).length,1);
  assert.equal(pushes.length,count);
  now+=9*3600_000;
  await runNotificationPushBatch();
  assert.equal(pushes.length,count+1);
  assert.equal(pushes.at(-1).data.recipientId,"night");
});
test("delayed pushes are suppressed on renewal, deletion, or expiry",async()=>{
  now=base+100*day;
  const count=pushes.length;
  offline=true;
  const end=now+day;
  for (const uid of ["delayed","deleted","elapsed"]) {
    await profile(uid,true);
    await set("listings/"+uid,ad(uid,uid==="elapsed"?now+60000:end));
  }
  assert.equal(await scan(),3);
  assert.equal(pushes.length,count);
  offline=false;
  await renew("delayed","delayed",end);
  await db.doc("listings/deleted").delete();
  now+=120000;
  await runNotificationPushBatch();
  assert.equal(pushes.length,count);
});
test("new reminders do not duplicate the old recommendation; customer requests retain their own rule",async()=>{
  now=base+150*day;
  const uid="subscriber";
  await profile(uid,true);
  await set("listings/subscribed",ad(uid,now+2*day));
  await set("customerRequests/customer",{...ad(uid,now+2*day),customerId:uid});
  await db.doc("engagementProfiles/"+uid).update({lastSentAt:now-3*3600000});
  assert.equal(await scan(),1);
  await runEngagementJob();
  const messages=pushes.filter(p=>p.data.recipientId===uid);
  assert.equal(messages.filter(m=>m.data.entityId==="subscribed").length,1);
  assert.equal(messages.filter(m=>m.data.entityId==="customer" && m.data.type==="engagement_expiry").length,1);
});
test("legacy publishedAt, server-only deadlines, prior nickname and closed ads",async()=>{
  now=base+200*day;
  await profile("archive");
  const end=now+day;
  const record=ad("archive",end);
  record.publishedAt=record.createdAt;
  delete record.expiresAt;delete record.createdAt;
  await set("listings/archive",record);
  assert.equal(await scan(),1);
  await assert.rejects(db.runTransaction(async tx=>{
    const policy = new DocumentPolicy(tx.db,{uid:"archive",auth_time:100});
    await policy.initialize();
    await tx.db.commit([{kind:"set",path:"listings/archive",value:encode({extendedFrom:stamp(end)}),merge:true}],[],
      (_db,m,a,b,c) => policy.write(m,a,b,c));
  }),{code:"permission-denied"});
  await db.doc("users/archive").update({displayName:"Старый_ник"});
  await assert.rejects(renew("archive","archive",end),{status:400});
  await patch("archive",{displayName:"Роман Соколов"});
  await renew("archive","archive",end);
  await db.doc("listings/archive").update({status:"closed"});
  now=end+60_000;
  await scan();
  const saved=await get("listings/archive");
  assert.equal(saved.authorName,"Роман Соколов");
  assert.equal(saved.status,"closed");
  assert.equal(saved.renewalCount,1);
});
