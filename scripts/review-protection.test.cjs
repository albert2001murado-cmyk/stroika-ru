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
const messages = [];
// Emulate Next's response lifecycle. A test can finish a response before
// the app sends its second request, or stop after the first request.
const pendingWork = [];
const admin = {
  async getUser(uid) { return {uid, customClaims: { moderator: ["staff","inactiveStaff"].includes(uid) }}; },
  async verifyIdToken(uid) { return {uid, auth_time: 100, moderator: ["staff", "inactiveStaff"].includes(uid)}; },
};
Module._load = function(request,parent,isMain) {
  if (parent?.filename.startsWith(src + path.sep)) {
    if (request === "next/server" && parent.filename === path.join(src,"app/api/database/route.ts"))
      return { after: job => pendingWork.push(job) };
    if (request === "./firebase-admin" || request === "@/lib/firebase-admin")
      return { getRawAdminAuth: () => admin, getAdminAuth: () => admin, getAdminDb: () => db };
    if (request === "@/lib/server-notifications")
      return { deliverServerNotification: async data => { messages.push(data); } };
    if (request === "server-only") return {};
  }
  return load.call(this, request.startsWith("@/") ? path.join(src,request.slice(2)) : request, parent, isMain);
};
require.extensions[".ts"] = (mod,file) => mod._compile(ts.transpileModule(fs.readFileSync(file,"utf8"),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}
}).outputText,file);
const { PostgresFirestore } = require("../src/lib/database/postgres");
const { Timestamp } = require("../src/lib/database/admin-values");
const { encode, decode } = require("../src/lib/database/value");
const { reviewDecision, visibleReview } = require("../src/lib/review-content-policy");
const { processReview } = require("../src/lib/review-moderation-server");
const { updateModerationReport } = require("../src/lib/moderation-console-server");
const { POST } = require("../src/app/api/database/route");
const { publicReview } = require("../src/lib/feedback-server");
const query = (s,args) => sql.query(s,args);
const get = async key => (await db.doc(key).get()).data();
const set = (key,data) => db.doc(key).set(data);
const draft = {authorId:"customer",listingId:"work",rating:4,text:"Работа выполнена аккуратно.",moderationStatus:"pending",moderationStage:"queued"};
const report = {reporterId:"customer",targetType:"listing",targetId:"work",targetOwnerId:"master",reason:"Другое",comment:"Просьба проверить",status:"open"};
async function local(user,body) {
  const request = new Request("https://example.test/api/database",{method:"POST",
    headers:{"Content-Type":"application/json",...(user ? {authorization:"Bearer "+user} : {})},body:JSON.stringify(body)});
  const res = await POST(request);
  return {status:res.status,...await res.json(),responseJobs:pendingWork.splice(0)};
}
const submit = (uid,path,data) => local(uid,{action:"commit",mutations:[{kind:"set",path,value:encode(data)}]});
const loadReviews = (id="work") => local(null,{action:"read",target:{selection:{path:"reviews",
  filters:[{field:["listingId"],op:"==",value:encode(id)}]}}});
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
  for (const id of ["customer","master","other","inactive","staff","inactiveStaff","writer","reader","limited"]) {
    await set("users/"+id,{displayName:id,moderationStatus:id.startsWith("inactive")?"blocked":"active"});
  }
  await set("listings/work",{authorId:"master", title:"Работа", moderationStatus:"approved"});
  await set("customerRequests/task",{customerId:"customer",title:"Задание",moderationStatus:"approved"});
});
after(async()=>{ await sql.close(); });

test("polite positive and negative comments, numbers, comparison and emoji are allowed",()=>{
  for (const text of ["Отлично!", "Мастер опоздал, не рекомендую", "Привёз 3 м³ за 2 часа", "Сделали за < 5 минут 👍", "Плитка 20 × 30, всё ровно", "Стало лучше 👷‍♂️"]) {
    assert.equal(reviewDecision({text,rating:1}).decision,"approved",text);
  }
});
test("markup, test words, number-only spam, contact details and invalid ratings stay out",()=>{
  for (const text of ["<script>alert('XSS!');</script>", "<b>Отзыв</b>", "&lt;b&gt;текст&lt;/b&gt;", "context", "123456789", "Тест", "а".repeat(1001), "Сайт https://example.test", "Пишите mail@example.test", "Звоните 8 900 000 00 00"]) {
    assert.equal(reviewDecision({...draft,text}).decision,"rejected",text.slice(0,40));
  }
  for(const rating of [0,6,2.1,"4",null]) assert.equal(reviewDecision({...draft,rating}).decision,"rejected");
});
test("signed-in customer can submit without an offer, server authors the public fields",async()=>{
  const result=await submit("customer","reviews/valid",{...draft,authorName:"Имя",authorAvatarUrl:"invalid",createdAt:1,extra:"test"});
  assert.equal(result.status,200,JSON.stringify(result));
  const created=await get("reviews/valid");
  assert.equal(created.authorName,"customer");
  assert.equal(created.targetUserId,"master");
  assert.equal(created.authorAvatarUrl,"");
  assert.equal(created.extra,undefined);
  assert.ok(created.createdAt instanceof Timestamp);
  assert.equal((await loadReviews()).documents.length,0);
  assert.equal((await local(null,{action:"read",target:{path:"reviews/valid"}})).status,403);
});
test("moderation checks account, rating, publication ownership and text before storage",async()=>{
  assert.equal((await submit(null,"reviews/anon",draft)).status,401);
  for (const [i,change] of [{authorId:"other"},{targetUserId:"other"},{listingId:"missing"},{requestId:"task"},
      {text:"<b>Текст</b>"},{rating:6},{moderationStatus:"approved"}].entries()) {
    const key="reviews/bad"+i;
    assert.ok([400,403,409].includes((await submit("customer",key,{...draft,...change})).status));
    assert.equal(await get(key),undefined);
  }
  assert.equal((await submit("master","reviews/self",{...draft,authorId:"master"})).status,400);
});
test("one review per publication including pending submissions",async()=>{
  const again = await submit("customer","reviews/duplicate",draft);
  assert.equal(again.status,409);
  assert.equal(again.code,"already-exists");
  const items=await Promise.all([processReview("valid"),processReview("valid")]);
  assert.deepEqual(items.map(item=>item.state).sort(),["processed","skipped"]);
  assert.equal(messages.length,1);
  assert.equal((await submit("customer","reviews/duplicate2",draft)).status,409);
  assert.equal((await get("listings/work")).reviewsCount,1);
  assert.equal((await get("users/master")).ratingAverage,4);
  const response=await loadReviews();
  assert.equal(response.documents.length,1);
  const data=decode(response.documents[0].value,{timestamp:(seconds,nanos)=>new Timestamp(seconds,nanos)});
  assert.equal(data.authorName,"customer");
  assert.equal(data.moderationRunId,undefined);
});
test("new mobile and web forms and the old endpoint agree on review submission",async()=>{
  const one = require("../src/app/api/moderation/review/submit/route");
  const many = require("../src/app/api/moderation/reviews/submit/route");
  assert.equal(one.POST,many.POST);
  const result = await submit("master","reviews/requestReview",{requestId:"task",authorId:"master",text:"Всё честно!",rating:5,moderationStatus:"pending"});
  assert.equal(result.status,200);
  const request = new Request("https://example.test/api/moderation/reviews/submit",{method:"POST",headers:{authorization:"Bearer master","Content-Type":"application/json"},body:JSON.stringify({reviewId:"requestReview"})});
  const response=await many.POST(request);
  assert.equal(response.status,200);
  assert.equal((await response.json()).decision,"approved");
  assert.equal((await get("users/customer")).ratingAverage,5);
});
test("old unsafe reviews never contribute to the public list or the average",async()=>{
  const legacy={...draft,moderationStatus:"approved",text:"<b>Пример</b>"};
  await set("reviews/legacy",legacy);
  assert.equal(visibleReview(legacy),false);
  assert.equal(publicReview(legacy),null);
  assert.equal((await loadReviews()).documents.length,1);
  assert.equal(visibleReview({text:"Отлично",rating:5}),true);
});
test("a block applied during the wait for moderation prevents publication",async()=>{
  await submit("writer","reviews/wait",{...draft,authorId:"writer"});
  await db.doc("users/writer").update({moderationStatus:"blocked"});
  assert.equal((await processReview("wait")).decision,"rejected");
  assert.equal((await get("listings/work")).reviewsCount,1);
});
test("blocked accounts, including moderators, can only read their own profile state",async()=>{
  for (const uid of ["inactive","inactiveStaff"]) {
    assert.equal((await local(uid,{action:"read",target:{path:"users/"+uid}})).status,200);
    assert.equal((await submit(uid,"availability/"+uid,{enabled:true})).status,403);
    assert.equal((await submit(uid,"users/"+uid,{moderationStatus:"active"})).status,403);
    assert.equal((await local(uid,{action:"read",target:{selection:{path:"users"}}})).status,403);
  }
  assert.equal((await submit("staff","users/master",{moderationStatus:"blocked"})).status,403);
});
test("a complaint uses verified publication and actual chat membership",async()=>{
  assert.equal((await submit("customer","reports/bad",{...report,targetOwnerId:"other"})).status,403);
  assert.equal((await submit("customer","reports/good",{...report,targetTitle:"Название"})).status,200);
  assert.equal((await get("reports/good")).targetTitle,"Работа");
  await set("chats/thread",{participantIds:["customer","master"]});
  await set("chats/thread/messages/msg",{senderId:"master",text:"Содержание"});
  const data={...report,targetType:"message",targetId:"msg",targetSnapshot:{chatId:"thread",text:"Текст из формы"}};
  assert.equal((await submit("other","reports/outside",{...data,reporterId:"other"})).status,403);
  assert.equal((await submit("reader","reports/fromReader",{...data,reporterId:"reader"})).status,403);
  assert.equal((await submit("customer","reports/message",data)).status,200);
  assert.equal((await get("reports/message")).targetSnapshot.text,"Содержание");
});
test("changed or stale report cannot sanction the wrong user",async()=>{
  await set("reports/old",{...report,targetOwnerId:"other"});
  await assert.rejects(updateModerationReport({action:"block-account",reportId:"old"},"staff"),{status:409});
  assert.equal((await get("users/other")).moderationStatus,"active");
  await assert.rejects(updateModerationReport({action:"block-account",reportId:"good"},"inactiveStaff"),{status:403});
  assert.equal((await get("users/master")).moderationStatus,"active");
});
test("a complaint can be resolved by hiding the review without banning the author",async()=>{
  const result = await submit("master","reports/review",{...report, reporterId:"master",targetType:"review",targetId:"valid",targetOwnerId:"customer"});
  assert.equal(result.status,200);
  assert.equal((await get("reports/review")).targetSnapshot.text,draft.text);
  await updateModerationReport({action:"hide-review",reportId:"review"},"staff");
  assert.equal((await get("users/customer")).moderationStatus,"active");
  assert.equal((await get("users/master")).ratingAverage,0);
  assert.equal((await get("listings/work")).reviewsCount,0);
  assert.equal((await loadReviews()).documents.length,0);
  assert.equal((await get("reports/review")).status,"resolved");
  await assert.rejects(updateModerationReport({action:"hide-review",reportId:"review"},"staff"),{status:409});
});
test("the 10-minute publication limit is stored in the shared database",async()=>{
  for(let i=0;i<6;i++) {
    await set("listings/job"+i,{authorId:"master"});
    const out=await submit("limited","reviews/job"+i,{...draft,listingId:"job"+i,authorId:"limited"});
    assert.equal(out.status,i===5?429:200);
  }
});
test("messages-only request does not return the phone publicly", async()=>{
  await set("customerRequests/contact",{customerId:"customer",contactPreference:"messages",customerPhone:"private",phone:"private",title:"Заявка"});
  const target={path:"customerRequests/contact"};
  for(const uid of [null,"other","customer"]){
    const value=(await local(uid,{action:"read",target})).document.value;
    const data=decode(value,{});
    assert.equal(data.customerPhone,uid==="customer"?"private":undefined);
    assert.equal(data.phone,uid==="customer"?"private":undefined);
    assert.equal(data.title,"Заявка");
  }
});
test("a complaint confirmed by a moderator blocks the verified owner only",async()=>{
  await updateModerationReport({action:"block-account",reportId:"good"},"staff");
  assert.equal((await get("users/master")).moderationStatus,"blocked");
  assert.equal((await get("users/customer")).moderationStatus,"active");
  assert.equal((await get("users/other")).moderationStatus,"active");
});
test("counter preview is read-only and apply is idempotent without deleting old reviews",async()=>{
  const {recount} = require("./recount-reviews.cjs");
  const {FieldPath} = require("../src/lib/database/admin-values");
  await db.doc("listings/work").update({ratingAverage:5,averageRating:5,reviewsCount:1});
  assert.equal((await recount(db,FieldPath)).countersToUpdate,1);
  assert.equal((await get("listings/work")).reviewsCount,1);
  assert.equal((await recount(db,FieldPath,true)).updated,1);
  assert.equal((await get("listings/work")).reviewsCount,0);
  assert.equal((await get("reviews/legacy")).moderationStatus,"approved");
  assert.equal((await recount(db,FieldPath,true)).updated,0);
});

const oldForm = { ...draft, authorId:"mobileAuthor", listingId:"truck", publicationId:"truck", publicationKind:"listing",
  listingTitle:"Старое название", listingAuthorId:"driver", targetUserId:"driver",
  targetUserName:"Имя из кеша", publicationTitle:"Старое название", authorName:"Имя из приложения",
  authorAvatarUrl:"", moderationReason:"" };
test("the first mobile save starts moderation even if the app immediately closes",async()=>{
  await set("users/mobileAuthor",{displayName:"mobileAuthor"});
  await set("users/driver",{displayName:"Павел"});
  await set("listings/truck",{authorId:"driver",title:"Автокран",moderationStatus:"approved"});
  const saved=await submit("mobileAuthor","reviews/firstMobile",oldForm);
  assert.equal(saved.status,200);
  assert.equal(saved.responseJobs.length,1);
  assert.equal((await loadReviews("truck")).documents.length,0);
  await saved.responseJobs[0]();
  const review=await get("reviews/firstMobile");
  assert.equal(review.moderationStatus,"approved");
  assert.equal(review.authorName,"mobileAuthor");
  assert.equal(review.publicationTitle,"Автокран");
  assert.equal((await loadReviews("truck")).documents.length,1);
  assert.equal((await get("users/driver")).ratingAverage,4);
});
test("a later call from either URL reads the same result without a second notification",async()=>{
  for (const kind of ["reviews","review"]) {
    const request=new Request("https://example.test/api/moderation/"+kind+"/submit",{method:"POST",
      headers:{authorization:"Bearer mobileAuthor","Content-Type":"application/json"},
      body:JSON.stringify({reviewId:"firstMobile"})});
    const route=require("../src/app/api/moderation/"+kind+"/submit/route");
    const response=await route.POST(request);
    assert.equal(response.status,200);
    assert.equal((await response.json()).decision,"approved");
  }
  assert.equal(messages.filter(x=>x.entityId==="firstMobile").length,1);
  assert.equal((await get("listings/truck")).reviewsCount,1);
});
test("legacy text refusals and duplicates explain the failure only in the author's inbox",async()=>{
  const inbox="users/mobileAuthor/notifications";
  const path=inbox+"/review-submission-notice";
  const sent=messages.length;
  for (const [i,text] of ["<b>Не публиковать</b>","Отличная работа"].entries()) {
    const attempt=await submit("mobileAuthor","reviews/refused"+i,{...oldForm,text});
    assert.equal(attempt.status,i?409:400);
    assert.equal(attempt.responseJobs.length,1);
    await attempt.responseJobs[0]();
    assert.equal(await get("reviews/refused"+i),undefined);
    const explanation=await get(path);
    assert.equal(explanation.userId,"mobileAuthor");
    assert.equal(explanation.body,attempt.error);
    assert.equal(explanation.url,"/listing/truck");
    assert.equal(explanation.read,false);
    assert.ok(!JSON.stringify(explanation).includes(text));
  }
  assert.equal(messages.length,sent);
  assert.equal((await local("mobileAuthor",{action:"read",target:{selection:{path:inbox}}})).documents.length,1);
  assert.equal((await local("other",{action:"read",target:{path}})).status,403);
  assert.equal((await get("listings/truck")).reviewsCount,1);
});
test("wrong author, blocked profile and modern form do not create legacy notices",async()=>{
  for (const [uid,data] of [["other",oldForm],["inactive",{...oldForm,authorId:"inactive"}],
    ["mobileAuthor",{...oldForm,authorName:undefined}]]) {
    const attempt=await submit(uid,"reviews/noNotice",JSON.parse(JSON.stringify({...data,text:"context"})));
    assert.ok([403,400].includes(attempt.status));
    assert.equal(attempt.responseJobs.length,0);
  }
});
