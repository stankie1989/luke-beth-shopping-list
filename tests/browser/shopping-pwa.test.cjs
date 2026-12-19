const test=require("node:test");
const assert=require("node:assert/strict");
const { createServer }=require("node:http");
const { mkdtemp, readFile, rm }=require("node:fs/promises");
const { tmpdir }=require("node:os");
const path=require("node:path");
const { chromium }=require("playwright-core");
const { ids,createDatabase,asUser,snapshot,apply }=require("../support/database.cjs");

const root=path.resolve(__dirname,"../..");
const project="vzyllteamuhvbgmoyfgr.supabase.co";
const mime={".html":"text/html",".js":"text/javascript",".css":"text/css",".webmanifest":"application/manifest+json",
 ".png":"image/png",".svg":"image/svg+xml"};
const localToken=id=>["eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9",Buffer.from(JSON.stringify({sub:id,exp:Math.floor(Date.now()/1000)+3600})).toString("base64url"),"Zml4dHVyZQ"].join(".");
const person=id=>({id,email:id===ids.luke?"luke@fixture.test":"beth@fixture.test",role:"authenticated",
 aud:"authenticated",user_metadata:{},app_metadata:{},created_at:"2026-01-01T00:00:00Z"});

async function createHarness(t){
 const db=await createDatabase();
 const directory=await mkdtemp(path.join(tmpdir(),"shopping-pwa-"));
 let nextWorker=false;
 const server=createServer(async(req,res)=>{
  const filename=new URL(req.url,"http://localhost").pathname;
  const resolved=path.join(root,filename==="/"?"index.html":filename);
  if(!resolved.startsWith(root+path.sep)){res.writeHead(403).end();return;}
  try{
   const content=await readFile(resolved);
   res.setHeader("Content-Type",mime[path.extname(resolved)]||"application/octet-stream");
   res.setHeader("Cache-Control","no-store");
   res.end(path.basename(resolved)==="sw.js"&&nextWorker?Buffer.concat([content,Buffer.from("\n// Test worker replacement\n")]):content);
  }catch{res.writeHead(404).end();}
 });
 await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
 const url="http://127.0.0.1:"+server.address().port;
 const contexts=new Set(), peers=new Set();
 t.after(async()=>{
  for(const ctx of contexts)await ctx.close().catch(()=>{});
  await new Promise(resolve=>server.close(resolve));
  await db.close();
  await rm(directory,{recursive:true,force:true,maxRetries:3});
 });
 const controls={offline:new Set(),drop:new Map(),applied:new Map(),errors:[],requests:[]};
 const emit=(table,record,event="UPDATE")=>{
  for(const peer of peers)peer(table,record,event);
 };
 async function device(name,id){
  const context=await chromium.launchPersistentContext(path.join(directory,name),{
   channel:process.env.SHOPPING_TEST_CHROMIUM||"msedge",viewport:{width:390,height:844},isMobile:true,hasTouch:true,
  });
  contexts.add(context);context.on("close",()=>contexts.delete(context));
  await context.routeWebSocket("**/*",socket=>{
   const subscriptions=new Map();
   socket.onMessage(raw=>{
    const parsed=JSON.parse(raw.toString());
    const array=Array.isArray(parsed);
    const frame=array?{join_ref:parsed[0],ref:parsed[1],topic:parsed[2],event:parsed[3],payload:parsed[4]}:parsed;
    const send=(event,payload,ref=frame.ref)=>socket.send(JSON.stringify(array?
     [frame.join_ref,ref,frame.topic,event,payload]:{topic:frame.topic,event,payload,ref,join_ref:frame.join_ref}));
    if(frame.event==="phx_join"){
     const changes=(frame.payload.config.postgres_changes||[]).map((entry,i)=>({...entry,id:i+1}));
     const forward=(table,record,event)=>{
      const ids=changes.filter(entry=>entry.table===table).map(entry=>entry.id);
      if(ids.length&&!controls.offline.has(name))send("postgres_changes",{ids,data:{schema:"public",table,type:event,
       record,old_record:{},columns:[]}},null);
     };
     subscriptions.set(frame.topic,forward);peers.add(forward);
     send("phx_reply",{status:"ok",response:{postgres_changes:changes}});
    }else if(["heartbeat","phx_leave","access_token","presence"].includes(frame.event)){
     send("phx_reply",{status:"ok",response:{}});
    }
   });
   socket.onClose(()=>{for(const peer of subscriptions.values())peers.delete(peer);});
  });
  await context.route("**/*",async route=>{
   const req=route.request(),remote=new URL(req.url());
   if(remote.origin===url){await route.continue();return;}
   if(remote.hostname!==project){await route.abort();return;}
   if(controls.offline.has(name)){await route.abort("internetdisconnected");return;}
   const endpoint=remote.pathname.split("/").at(-1);
   controls.requests.push(name+":"+req.method()+":"+endpoint);
   const headers=req.headers(),auth=headers.authorization?.split(" ")[1];
   const who=auth===localToken(ids.luke)?ids.luke:auth===localToken(ids.beth)?ids.beth:
    [ids.luke,ids.beth].find(id=>{
     try{return JSON.parse(Buffer.from(auth?.split(".")[1]||"","base64url")).sub===id;}
     catch{return false;}
    });
   const response=(value,status=200)=>route.fulfill({json:value,status,headers:{"access-control-allow-origin":"*"}});
   try{
    if(endpoint==="token"){
     const credentials=req.postDataJSON();
     const user=credentials.email==="beth@fixture.test"?ids.beth:credentials.email==="luke@fixture.test"?ids.luke:null;
     if(!user||credentials.password!=="fixture-password")return await response({msg:"Invalid login credentials",code:"invalid_credentials"},400);
     return await response({access_token:localToken(user),refresh_token:"refresh-fixture-"+user,
      token_type:"bearer",expires_in:3600,user:person(user)});
    }
    if(endpoint==="logout")return await route.fulfill({status:204});
    if(remote.pathname.startsWith("/auth/"))return await response({user:person(who||id)});
    if(!who)return await response({message:"No test session"},401);
    if(endpoint==="shopping_sync_snapshot"){
     const body=req.postDataJSON();
     const value=await snapshot(db,who,body.p_list,body.p_operations,body.p_household,body.p_actor);
     return await response(value);
    }
    if(endpoint==="shopping_sync_apply"){
     const body=req.postDataJSON();
     const key=name+":"+body.p_kind;
     const drop=controls.drop.get(key);
     if(drop==="before"){
      controls.offline.add(name);controls.drop.delete(key);
      return await route.abort("internetdisconnected");
     }
     const value=await apply(db,who,body.p_list,{id:body.p_operation,kind:body.p_kind,item:body.p_item,patch:body.p_patch},body.p_household,body.p_actor);
     controls.applied.set(body.p_operation,(controls.applied.get(body.p_operation)||0)+1);
     emit("shopping_list_sync_state",{list_id:body.p_list});
     if(drop==="after"){
      controls.offline.add(name);controls.drop.delete(key);
      return await route.abort("internetdisconnected");
     }
     return await response(value);
    }
    if(endpoint==="household_store_layouts"&&req.method()!=="GET"){
     const body=req.postDataJSON();
     if(req.method()==="POST"){
      const rows=[];
      for(const entry of Array.isArray(body)?body:[body]){
       const conflict=remote.searchParams.has("on_conflict")?" on conflict (household_id,name_key) do nothing":"";
       const result=await asUser(db,who,"insert into household_store_layouts(id,household_id,name,category_order) values ($1,$2,$3,$4)"+conflict+" returning *",
        [entry.id,entry.household_id,entry.name,entry.category_order]);
       rows.push(...result.rows);
       for(const row of result.rows)emit(endpoint,row,"INSERT");
      }
      return await response(rows,201);
     }
     const filters=["household_id","id","revision"].map(key=>remote.searchParams.get(key).slice(3));
     const result=await asUser(db,who,"update household_store_layouts set name=coalesce($4,name),category_order=coalesce($5,category_order),archived=coalesce($6,archived) where household_id=$1 and id=$2 and revision=$3 returning *",
      [...filters,body.name??null,body.category_order??null,body.archived??null]);
     for(const row of result.rows)emit(endpoint,row);
     return await response(result.rows);
    }
    if(["household_members","households","shopping_lists","household_categories","household_item_category_rules","household_store_layouts"].includes(endpoint)){
     const filters=[],values=[];
     for(const key of ["id","user_id","household_id"]){
      const value=remote.searchParams.get(key);
      if(value?.startsWith("eq.")){
       values.push(value.slice(3));filters.push(key+"=$"+values.length);
      }
     }
     const ordering=endpoint==="shopping_lists"?" order by created_at":"";
     const result=await asUser(db,who,"select * from "+endpoint+(filters.length?" where "+filters.join(" and "):"")+ordering,values);
     const object=(headers.accept||"").includes("object");
     return await response(object?result.rows[0]||null:result.rows);
    }
    if(endpoint==="lounge-ai")return await response({ok:true,skipped:"done"});
    if(endpoint==="google-calendar-oauth")return await response({connected:false,shifts:[]});
    if(endpoint==="lounge_status")return await response({ai_available:true});
    return await response([]);
   }catch(error){
    return await response({message:error.message,code:error.code},error.code==="42501"?403:500);
   }
  });
  const page=context.pages()[0]||await context.newPage();
  page.on("pageerror",error=>controls.errors.push(error.message));
  if(controls.offline.has(name))await context.setOffline(true);
  return {name,context,page};
 }
 async function signIn(device,name){
  const {page}=device;
  await page.goto(url);
  await page.waitForFunction(()=>!!navigator.serviceWorker.controller);
  await page.locator("#authEmail").fill(name+"@fixture.test");
  await page.locator("#authPassword").fill("fixture-password");
  await page.locator("#authSubmit").click();
  try{await page.locator("#items .item").first().waitFor({timeout:12000});}
  catch(error){
   throw new Error(JSON.stringify({auth:await page.locator("#authMessage").textContent(),
    sync:await page.locator("#syncLabel").textContent(),errors:controls.errors,requests:controls.requests.slice(-30)}),{cause:error});
  }
 }
 async function offline(device,value){
  if(value)controls.offline.add(device.name);else controls.offline.delete(device.name);
  await device.context.setOffline(value);
  if(!value)await device.page.evaluate(()=>window.dispatchEvent(new Event("online")));
 }
 return {db,url,device,signIn,offline,controls,update:()=>{nextWorker=true;}};
}
async function selectList(page,name){
 await page.locator("#listSwitcherButton").click();
 await page.locator("#switchListsOptions button").filter({hasText:name}).click();
 await page.locator("#activeListName").filter({hasText:name}).waitFor();
}
async function status(page,pattern){
 try{await page.waitForFunction(regex=>new RegExp(regex).test(document.querySelector("#syncLabel").textContent),pattern,{timeout:12000});}
 catch(error){
  const actual=await page.evaluate(()=>({
   label:document.querySelector("#syncLabel").textContent,
   queue:Object.values(shoppingContext?.record?.lists||{}).flatMap(list=>list.pending.map(change=>[change.kind,change.patch])),
   toast:document.querySelector("#toast").textContent,
  }));
  throw new Error("Expected status "+pattern+"; got "+JSON.stringify(actual),{cause:error});
 }
}
const row=(page,name)=>page.locator("#items .item").filter({has:page.locator(".item-name").filter({hasText:name})});
async function checkStoreLayout(page){
 const issues=await page.evaluate(()=>{
  const dialog=document.querySelector("#storesDialog");
  const root=dialog.open?dialog:document.querySelector("#shoppingModeScreen");
  const visible=el=>el.getClientRects().length>0;
  const errors=[];
  for(const el of [root,...root.querySelectorAll("section,ol,li,form,button,#storeOptions")].filter(visible)){
   const box=el.getBoundingClientRect();
   if(box.left<0||box.right>innerWidth+1||el.scrollWidth>el.clientWidth+1)errors.push("overflow "+(el.id||el.className));
   if(el.matches("#storesDialog button,#shoppingModeStore")&&(box.width<44||box.height<44))errors.push("small target "+el.outerHTML.slice(0,90));
  }
  if(root.getBoundingClientRect().bottom>innerHeight+1)errors.push("outside viewport");
  return errors;
 });
 assert.deepEqual(issues,[]);
}

test("household store orders sync between phones and survive an offline mobile restart",{timeout:120000},async t=>{
 const h=await createHarness(t);
 let luke=await h.device("luke",ids.luke);
 await h.signIn(luke,"luke");
 let page=luke.page;
 await page.evaluate(async()=>{
  await shoppingSync.saveStores(shoppingContext.user,shoppingContext.household,{
   stores:[{id:crypto.randomUUID(),name:"Saved before update",order:["Bakery","Dairy & Eggs"]}],selected:""
  });
 });
 await page.reload();
 await page.locator("#items .item").first().waitFor();
 const beth=await h.device("beth",ids.beth);
 await h.signIn(beth,"beth");
 await beth.page.locator("#shoppingModeButton").click();
 await beth.page.locator("#shoppingModeStore").click();
 await beth.page.locator("#storeOptions button").filter({hasText:"Saved before update"}).waitFor();
 const click=selector=>page.locator(selector).click();
 const option=name=>page.locator("#storeOptions button").filter({hasText:name});
 const pick=async name=>{
  await click("#shoppingModeStore");
  await checkStoreLayout(page);
  await option(name).click();
  await page.locator("#storesDialog").waitFor({state:"hidden"});
  assert.equal(await page.locator("#activeStoreName").textContent(),name);
 };
 const headings=()=>page.locator("#shoppingModeItems h3").allTextContents();
 await click("#settingsButton");
 await click("#openStores");
 await checkStoreLayout(page);
 for(const name of ["First shop","Second shop"]){
  await click("#newStore");
  await page.locator("#storeName").fill(name);
  await checkStoreLayout(page);
  await click("#saveStoreName");
  await page.locator("#editingStoreName").filter({hasText:name}).waitFor();
  await checkStoreLayout(page);
  if(name==="First shop")await click("#backToStores");
 }
 await page.getByRole("button",{name:"Move Bakery up"}).click();
 await page.locator("#storeOrder li:nth-child(3) strong").filter({hasText:"Bakery"}).waitFor();
 assert.equal(await page.locator("#storeOrder button:focus").getAttribute("aria-label"),"Move Bakery up");
 assert.ok(await page.locator("#storeOrder li:first-child button").first().isDisabled());
 assert.ok(await page.locator("#storeOrder li:last-child button").last().isDisabled());
 if(process.env.SHOPPING_STORE_SCREENSHOT)await page.screenshot({path:process.env.SHOPPING_STORE_SCREENSHOT});
 await click("#backToStores");
 await option("Second shop").click();
 await click("#renameStore");
 await page.locator("#storeName").fill("first SHOP");
 await click("#saveStoreName");
 await page.locator("#storeStatus.error").waitFor();
 await page.locator("#storeName").fill("Town centre");
 await click("#saveStoreName");
 await page.locator("#editingStoreName").filter({hasText:"Town centre"}).waitFor();
 await click("#closeStores");
 await click("#shoppingModeButton");
 assert.deepEqual(await headings(),[]);
 await pick("Town centre");
 assert.deepEqual((await headings()).slice(0,2),["Bakery","Dairy & Eggs"]);
 await beth.page.locator("#storeOptions button").filter({hasText:"Town centre"}).click();
 await beth.page.locator("#shoppingModeItems h3").first().filter({hasText:"Bakery"}).waitFor();
 await checkStoreLayout(page);
 await h.offline(luke,true);
 await page.locator("#shoppingModeItems .item").filter({hasText:"Bread"}).locator("input").click();
 await status(page,"Offline.*1");
 await luke.context.close();
 luke=await h.device("luke",ids.luke);page=luke.page;
 await page.goto(h.url);
 await page.setViewportSize({width:320,height:568});
 await click("#shoppingModeButton");
 assert.equal(await page.locator("#activeStoreName").textContent(),"Town centre");
 assert.equal((await headings())[0],"Bakery");
 await checkStoreLayout(page);
 await pick("First shop");
 assert.equal((await headings())[0],"Dairy & Eggs");
 await pick("Default order");
 assert.deepEqual(await headings(),[]);
 assert.ok(await page.locator("#shoppingModeItems .item").filter({hasText:"Bread"}).locator("input").isChecked());
 await h.offline(luke,false);
 await status(page,"All changes synchronised|Live sync connected");
 await click("#shoppingModeStore");
 await click("#manageStores");
 await option("First shop").click();
 await checkStoreLayout(page);
 await click("#renameStore");
 await page.locator("#storeName").fill("W".repeat(60));
 await click("#saveStoreName");
 await page.locator("#editingStoreName").filter({hasText:"W".repeat(60)}).waitFor();
 await checkStoreLayout(page);
 await click("#backToStores");
 await checkStoreLayout(page);
 await click("#closeStores");
 await pick("W".repeat(60));
 await checkStoreLayout(page);
 await click("#shoppingModeStore");
 await click("#manageStores");
 await option("W".repeat(60)).click();
 await click("#renameStore");
 await checkStoreLayout(page);
 page.once("dialog",dialog=>dialog.accept());
 await click("#deleteStore");
 await page.locator("#newStore").waitFor();
 assert.equal(await option("W".repeat(60)).count(),0);
 await click("#closeStores");
 assert.equal(await page.locator("#activeStoreName").textContent(),"Default order");
 assert.equal(await beth.page.locator("#activeStoreName").textContent(),"Town centre");
 await status(page,"All changes synchronised|Live sync connected");
 await expectTick(page,"Bread",true);
 assert.deepEqual(h.controls.errors,[]);
});
async function expectTick(page,name,bought){
 const item=page.locator("#items .item").filter({hasText:name});
 await item.locator("input[type=checkbox]").waitFor({state:"attached"});
 await page.waitForFunction(({name,bought})=>[...document.querySelectorAll("#items .item")].some(row=>
  row.querySelector(".item-name").textContent===name&&row.querySelector("input[type=checkbox]").checked===bought),{name,bought});
}

test("mobile PWA survives offline refresh and profile restart and replays after two interrupted syncs", {timeout:120000},async t=>{
 const h=await createHarness(t);
 let luke=await h.device("luke",ids.luke);
 await h.signIn(luke,"luke");
 let {page}=luke;
 await h.offline(luke,true);
 await status(page,"Offline");
 await page.locator("#shoppingModeButton").click();
 for(const name of ["Milk","Apples","Bread"]){
  await page.locator("#shoppingModeItems .item").filter({hasText:name}).locator("input").check();
 }
 await page.locator("#shoppingModeItems .item").filter({hasText:"Apples"}).locator("input").uncheck();
 await status(page,"Offline.*4");
 await page.locator("#exitShoppingMode").click();
 await row(page,"Apples").getByRole("button",{name:"+",exact:true}).click();
 await status(page,"Offline.*5");
 await row(page,"Apples").getByRole("button",{name:"Change category for Apples"}).click();
 await page.getByRole("button",{name:"Snacks",exact:true}).click();
 await status(page,"Offline.*6");
 await page.locator("#newItem").fill("Offline jam");
 await page.locator("#addForm button.add-submit").click();
 await status(page,"Offline.*7");
 await page.getByRole("button",{name:"Delete Bread"}).click();
 await page.locator("#confirmDeleteItem").click();
 await status(page,"Offline.*8");
 await page.reload();
 await expectTick(page,"Milk",true);
 await expectTick(page,"Apples",false);
 await row(page,"Offline jam").waitFor();
 assert.equal(await page.getByRole("button",{name:"Delete Bread"}).count(),0);
 const beth=await h.device("beth",ids.beth);
 await h.signIn(beth,"beth");
 await beth.page.getByRole("checkbox",{name:"Mark Milk as bought"}).click();
 await expectTick(beth.page,"Milk",true);
 await beth.page.getByRole("checkbox",{name:"Mark Milk as not bought"}).click();
 await expectTick(beth.page,"Milk",false);
 await status(beth.page,"All changes synchronised|Live sync connected");
 await beth.page.locator("#items .item").filter({hasText:"Milk"}).getByRole("button",{name:"+",exact:true}).click();
 await status(beth.page,"All changes synchronised|Live sync connected");
 await luke.context.close();
 luke=await h.device("luke",ids.luke);
 page=luke.page;
 await page.goto(h.url);
 await expectTick(page,"Milk",true);
 await status(page,"Offline.*8");
 h.controls.drop.set("luke:patch","after");
 await h.offline(luke,false);
 await status(page,"Sync failed");
 await expectTick(page,"Milk",true);
 h.controls.drop.set("luke:add","before");
 await h.offline(luke,false);
 await page.waitForFunction(()=>document.querySelector("#syncLabel").textContent.includes("Synchronising changes"));
 await status(page,"Sync failed");
 assert.equal(h.controls.drop.has("luke:add"),false);
 await expectTick(page,"Milk",true);
 await h.offline(luke,false);
 await status(page,"All changes synchronised|Live sync connected");
 const result=await snapshot(h.db,ids.beth,ids.main);
 const items=Object.fromEntries(result.items.map(item=>[item.name,item]));
 assert.equal(items.Milk.is_bought,true);
 assert.equal(items.Milk.quantity,2);
 assert.equal(items.Apples.is_bought,false);
 assert.equal(items.Apples.quantity,2);
 assert.equal(items.Apples.category,"Snacks");
 assert.equal(items.Bread,undefined);
 assert.equal(result.items.filter(item=>item.name==="Offline jam").length,1);
 await expectTick(beth.page,"Milk",true);
 assert.deepEqual(h.controls.errors,[]);
});

test("sharing, dismissal across reloads, account isolation, and update prompt", {timeout:120000},async t=>{
 const h=await createHarness(t);
 const luke=await h.device("luke",ids.luke);
 const beth=await h.device("beth",ids.beth);
 await h.signIn(luke,"luke");
 await h.signIn(beth,"beth");
 const share=async(page,list)=>{
  await page.locator("#shareButton").click();
  await page.locator("#shareMessage").filter({hasText:list}).waitFor();
  await page.locator("#confirmShare").click();
  await page.locator("#statusTitle").filter({hasText:"Shared with"}).waitFor({state:"attached"});
  assert.equal(await page.locator("#approvalCard").isVisible(),false);
 };
 await share(luke.page,"Shopping List");
 await beth.page.locator("#approvalTitle").filter({hasText:"Luke shared Shopping List"}).waitFor();
 await beth.page.locator("#likeListButton").click();
 await luke.page.locator("#statusTitle").filter({hasText:"Beth has liked"}).waitFor({state:"attached"});
 await selectList(luke.page,"Weekend");
 await selectList(beth.page,"Weekend");
 await share(luke.page,"Weekend");
 await beth.page.locator("#approvalTitle").filter({hasText:"Luke shared Weekend"}).waitFor();
 await beth.page.locator("#dismissApproval").click();
 await status(beth.page,"All changes synchronised|Live sync connected");
 await beth.page.reload();
 await beth.page.locator("#activeListName").filter({hasText:"Weekend"}).waitFor();
 assert.equal(await beth.page.locator("#approvalCard").isVisible(),false);
 await selectList(beth.page,"Shopping List");
 await beth.page.locator("#statusTitle").filter({hasText:"You have liked"}).waitFor({state:"attached"});
 await selectList(beth.page,"Weekend");
 assert.equal(await beth.page.locator("#approvalCard").isVisible(),false);
 await share(luke.page,"Weekend");
 await beth.page.locator("#approvalTitle").filter({hasText:"Luke shared Weekend"}).waitFor();
 await selectList(luke.page,"Private list");
 assert.equal(await luke.page.locator("#shareButton").isVisible(),false);
 await luke.page.locator("#newItem").fill("Private surprise");
 await luke.page.locator("#addForm .add-submit").click();
 await luke.page.getByRole("button",{name:"Delete Private surprise"}).waitFor();
 await status(luke.page,"All changes synchronised|Live sync connected");
 await luke.page.locator("#settingsButton").click();
 await luke.page.locator("#signOutButton").click();
 await h.signIn(luke,"beth");
 assert.equal(await luke.page.getByRole("button",{name:"Delete Private surprise"}).count(),0);
 await luke.page.locator("#listSwitcherButton").click();
 assert.equal(await luke.page.locator("#switchListsOptions").getByText("Private list").count(),0);
 await luke.page.locator("#closeSwitchLists").click();
 await luke.page.locator('.nav-item[data-tab="menu"]').click();
 await luke.page.locator("#menuPanel").waitFor();
 await luke.page.locator("#menuFavourites").click();
 await luke.page.locator("#favouritesDialog").waitFor();
 await luke.page.locator("#closeFavourites").click();
 await luke.page.locator('.nav-item[data-tab="lounge"]').click();
 await luke.page.locator("#loungePanel").waitFor();
 await luke.page.locator("#loungeMessageInput").waitFor();
 await luke.page.locator('.nav-item[data-tab="list"]').click();
 assert.ok(await luke.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
 h.update();
 await luke.page.evaluate(async()=>{const registration=await navigator.serviceWorker.ready;await registration.update();});
 await luke.page.locator("#updateBanner").waitFor();
 await luke.page.locator("#applyUpdate").click();
 await luke.page.locator("#authPanel").waitFor({state:"hidden"});
 assert.equal(await luke.page.locator('meta[name="application-version"]').getAttribute("content"),"2.1.4");
 assert.deepEqual(h.controls.errors,[]);
});
