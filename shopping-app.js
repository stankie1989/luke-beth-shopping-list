// Shopping data is rendered from the durable snapshot plus unacknowledged changes.
const SHOPPING_AUTH_KEY="sb-vzyllteamuhvbgmoyfgr-auth-token";
const SHOPPING_SIGNED_OUT_KEY="lb-shopping-local-sign-out";
let shoppingContext=null,homeRequest=0,shareDialogList=null;
const shoppingTabs=typeof BroadcastChannel==="function"?new BroadcastChannel("lb-shopping-sync"):null;

function activeShopping(ctx){
 return ctx&&ctx===shoppingContext&&ctx.user===state.user?.id&&ctx.household===state.householdId;
}
function newShoppingContext(user,household){
 if(shoppingContext)clearTimeout(shoppingContext.timer);
 return shoppingContext={user,household,record:null,dirty:new Set(),running:false,
  timer:null,delay:1000,retryAt:0,reachable:false,failed:false,justSynced:false,accessBlocked:false};
}
function shoppingDeadline(){
 const controller=new AbortController();
 const timeout=setTimeout(()=>controller.abort(),6500);
 return {signal:controller.signal,clear:()=>clearTimeout(timeout)};
}
async function shoppingRequest(build){
 const deadline=shoppingDeadline();
 try{return await build(deadline.signal);}
 finally{deadline.clear();}
}
function reportShoppingSync(){
 const ctx=shoppingContext;
 const count=activeShopping(ctx)?Object.values(ctx.record?.lists||{}).reduce((sum,list)=>sum+list.pending.length,0):0;
 let label="Connecting…",tone="waiting";
 if(ctx?.accessBlocked){label="Sync needs attention";tone="error";}
 else if(!navigator.onLine){label=count?"Offline · Changes saved on this device":"Offline";tone="offline";}
 else if(ctx?.running&&count){label="Synchronising changes";tone="waiting";}
 else if(ctx?.failed){label=count?"Sync failed · Retrying":"Connection unavailable · Retrying";tone="error";}
 else if(count){label="Waiting to synchronise";tone="waiting";}
 else if(ctx?.justSynced){label="All changes synchronised";tone="live";}
 else if(ctx?.reachable&&state.homeConnected){label="Live sync connected";tone="live";}
 else if(ctx?.reachable){label="All changes synchronised";tone="live";}
 for(const target of ["#syncLabel","#shoppingModeSync"]){
  const node=$(target);
  if(node){node.textContent=label+(count?" · "+count:"");node.dataset.tone=tone;}
 }
}
function renderShoppingRecord(ctx){
 if(!activeShopping(ctx)||!ctx.record)return;
 const list=currentList(),record=ctx.record,home=record.home;
 if(list&&home?.household.id===ctx.household){
  const result=shoppingSync.project(shoppingSync.listState(record,ctx.household,list.id),ctx.user,ctx.household,list.id);
  state.items=result.items;
  state.activity=result.activity.map(event=>({...event,display_name:state.members.find(member=>member.user_id===event.actor_id)?.display_name||"Household member"}));
  state.listStatus=result.version===undefined?null:{list_version:result.version};
  state.latestShare=list.is_shared?result.share:null;
  state.latestApproval=state.latestShare?.approved_at||null;
  state.listHasPendingEdits=result.itemChanges;
 }else{
  state.items=[];state.activity=[];state.listStatus=null;state.latestShare=null;state.latestApproval=null;state.listHasPendingEdits=false;
 }
 renderItems();renderActivity();renderListStatus();renderSharingNotifications();reportShoppingSync();
}
function renderSharingNotifications(){
 const host=$("#listShareNotifications"),ctx=shoppingContext;
 if(!host||!activeShopping(ctx)||!ctx.record)return;
 const pending=[];
 for(const list of state.lists.filter(list=>list.is_shared)){
  const projected=shoppingSync.project(shoppingSync.listState(ctx.record,ctx.household,list.id),ctx.user,ctx.household,list.id);
  const share=projected.share;
  if(share?.recipient_id===ctx.user&&!share.approved_at&&!share.dismissed_at&&!projected.itemChanges&&share.list_version===projected.version)pending.push({list,share});
 }
 host.replaceChildren();
 if(!pending.length){host.textContent="No shopping lists to review.";return;}
 for(const {list,share} of pending){
  const button=document.createElement("button");
  button.className="secondary-button";
  const name=state.members.find(member=>member.user_id===share.sender_id)?.display_name||"Your partner";
  button.textContent=name+" shared "+list.name;
  button.onclick=()=>{
   document.querySelector('.nav-item[data-tab="list"]').click();
   void switchList(list.id);
  };
  host.append(button);
 }
}
function applyShoppingHome(ctx,home,{choose=false}={}){
 if(!activeShopping(ctx))return;
 restoreStores(ctx.user,ctx.household,ctx.record);
 state.lists=home.lists;
 state.members=home.members;
 state.member=home.members.find(member=>member.user_id===ctx.user)||state.member;
 state.partner=home.members.find(member=>member.user_id!==ctx.user)||null;
 state.household=home.household;
 if(choose||!state.lists.some(list=>list.id===state.currentListId)){
  state.currentListId=(state.lists.find(list=>list.id===home.selected)||state.lists.find(list=>list.is_shared)||state.lists[0])?.id||null;
 }
 if(home.categories){
  SHOP_CATEGORIES=home.categories;
  learnedCategoryRules=home.rules;
 }
 if($("#appShell").classList.contains("logged-out"))showApp();
 renderHousehold();renderListControls();renderShoppingRecord(ctx);
}
async function saveShoppingHome(ctx){
 if(!activeShopping(ctx)||!state.household)return;
 const {invite_code,...household}=state.household;
 const home={household,lists:state.lists,members:state.members,selected:state.currentListId,
  categories:SHOP_CATEGORIES,rules:learnedCategoryRules};
 // Capture a value before opening the transaction, in case a list is switched meanwhile.
 try{ctx.record=await shoppingSync.saveHome(ctx.user,structuredClone(home));}
 catch{if(activeShopping(ctx))toast("Device storage is unavailable. Shopping changes cannot be saved on this device.");}
}
async function readShoppingRecord(ctx){
 if(!activeShopping(ctx))return;
 try{
  const record=await shoppingSync.account(ctx.user);
  if(!activeShopping(ctx))return;
  ctx.record=record;
  renderShoppingRecord(ctx);
 }catch{
  if(activeShopping(ctx))toast("Couldn't read shopping data saved on this device.");
 }
}
if(shoppingTabs)shoppingTabs.onmessage=event=>{
 const ctx=shoppingContext;
 if(event.data?.signedOut&&state.user?.id===event.data.signedOut){
  void clearAccountView();return;
 }
 if(!activeShopping(ctx)||event.data!==ctx.user)return;
 void readShoppingRecord(ctx);
};
function queueShoppingSync(ctx=shoppingContext,ids=[],wake=false){
 if(!activeShopping(ctx))return;
 ids.filter(Boolean).forEach(id=>ctx.dirty.add(id));
 if(wake)ctx.retryAt=0;
 clearTimeout(ctx.timer);
 ctx.timer=null;
 if(ctx.running||!navigator.onLine)return;
 ctx.timer=setTimeout(()=>void flushShopping(ctx),Math.max(80,ctx.retryAt-Date.now()));
}
async function saveShoppingChange(list,operations){
 const ctx=shoppingContext;
 if(!activeShopping(ctx)||!state.lists.some(entry=>entry.id===list))return false;
 try{
  ctx.record=await shoppingSync.enqueue(ctx.user,ctx.household,list,operations);
 }catch(error){
  if(activeShopping(ctx)){renderShoppingRecord(ctx);toast("Couldn't save this change on the device: "+error.message);}
  return false;
 }
 if(!activeShopping(ctx))return false;
 shoppingTabs?.postMessage(ctx.user);
 ctx.justSynced=false;
 renderShoppingRecord(ctx);
 queueShoppingSync(ctx,[list]);
 return true;
}
function shoppingError(error){
 return ["42501","22023","23514","22P02","PGRST202"].includes(error?.code)||
  [401,403].includes(error?.status)?"blocked":"retry";
}
async function flushShopping(ctx){
 if(!activeShopping(ctx)||ctx.running||!navigator.onLine)return;
 ctx.running=true;
 const targets=new Set(ctx.dirty);
 ctx.dirty.clear();
 let unreachable=false,blocked=false,confirmed=0,failed=false;
 try{
  ctx.record=await shoppingSync.account(ctx.user);
  if(!activeShopping(ctx))return;
  const visible=new Map(state.lists.map(list=>[list.id,list]));
  for(const [key,list] of Object.entries(ctx.record.lists)){
   if(!list.pending.length)continue;
   const [household,id]=key.split(":");
   if(household===ctx.household&&visible.has(id))targets.add(id);
   else blocked=true;
  }
  reportShoppingSync();
  for(const id of targets){
   if(!activeShopping(ctx)||!navigator.onLine)return;
   if(!visible.has(id))continue;
   const scope=shoppingSync.listState(ctx.record,ctx.household,id);
   // Reads bracket a batch. The first read can confirm a previous request whose reply was lost.
   const params={p_actor:ctx.user,p_household:ctx.household,p_list:id};
   const pull=async()=>{
    const before=await shoppingSync.account(ctx.user);
    const checked=shoppingSync.listState(before,ctx.household,id).pending.map(change=>change.id);
    const {data,error,status}=await shoppingRequest(signal=>db.rpc("shopping_sync_snapshot",{...params,p_operations:checked}).abortSignal(signal));
    if(!activeShopping(ctx))return null;
    if(error)throw {...error,status};
    if(!data)throw {code:"42501",message:"List is no longer available"};
    ctx.reachable=true;
    const record=await shoppingSync.accept(ctx.user,ctx.household,id,data,checked);
    if(!activeShopping(ctx))return null;
    ctx.record=record;
    const next=shoppingSync.listState(record,ctx.household,id);
    if(next.snapshot?.revision===data.revision){
     for(const [op,outcome] of Object.entries(data.conflicts)){
      if(checked.includes(op)&&!next.pending.some(change=>change.id===op)){
       const message={duplicate:"An item with that name is already on the list.",
        removed:"An item was removed before your edit could be applied.",
        share_changed:"The list changed before sharing or approval. Review it and try again."}[outcome];
       if(message)toast(message);
      }
     }
    }
    confirmed+=checked.length-next.pending.filter(change=>checked.includes(change.id)).length;
    if(next.pending.length!==checked.length)shoppingTabs?.postMessage(ctx.user);
    const share=next.snapshot?.share;
    if(share?.recipient_id===ctx.user&&await shoppingSync.claimNotice(ctx.user,ctx.household,id,share.id)&&activeShopping(ctx)){
     const list=state.lists.find(entry=>entry.id===id);
     if(list?.is_shared){
      const member=state.members.find(member=>member.user_id===share.sender_id);
      appNotice("Luke & Beth Shopping List",(member?.display_name||"Your partner")+" shared "+list.name,"luke-beth-share-"+share.id);
     }
    }
    return next;
   };
   try{
    const next=await pull();
    if(!next||!activeShopping(ctx))return;
    const batch=next.pending.slice(0,60);
    for(const change of batch){
     const {error,status}=await shoppingRequest(signal=>db.rpc("shopping_sync_apply",{
      ...params,p_operation:change.id,p_kind:change.kind,p_item:change.item||null,p_patch:change.patch
     }).abortSignal(signal));
     if(!activeShopping(ctx))return;
     if(error)throw {...error,status};
    }
    if(batch.length){
     const updated=await pull();
     if(updated?.pending.length)ctx.dirty.add(id);
     if(batch.some(change=>change.patch.remember))void loadHouseholdCategories();
    }
   }catch(error){
    if(!activeShopping(ctx))return;
    ctx.dirty.add(id);
    if(shoppingError(error)==="blocked"){
     blocked=true;
     if(!scope.pending.length&&error.code==="42501")void refreshShoppingDirectory(ctx);
    }else{
     failed=true;
     if(!error.status||error.status>=500){unreachable=true;break;}
    }
   }
  }
 }catch{
  failed=true;
  unreachable=true;
 }finally{
  if(!activeShopping(ctx))return;
  ctx.running=false;
  ctx.accessBlocked=blocked;
  ctx.failed=failed;
  ctx.justSynced=confirmed>0;
  if(unreachable)ctx.reachable=false;
  if(failed||blocked){
   for(const id of targets)ctx.dirty.add(id);
   ctx.retryAt=Date.now()+(blocked?30000:ctx.delay);
   ctx.delay=Math.min(ctx.delay*2,30000);
  }else{ctx.delay=1000;ctx.retryAt=0;}
  renderShoppingRecord(ctx);
  if(ctx.dirty.size)queueShoppingSync(ctx);
 }
}

let directoryRequest=null;
async function refreshShoppingDirectory(ctx=shoppingContext){
 if(!activeShopping(ctx)||!navigator.onLine||directoryRequest===ctx)return;
 directoryRequest=ctx;
 try{
  const {data:membership,error}=await shoppingRequest(signal=>db.from("household_members")
   .select("*").eq("user_id",ctx.user).maybeSingle().abortSignal(signal));
  if(!activeShopping(ctx)||error)return;
  if(!membership||membership.household_id!==ctx.household){
   await shoppingSync.saveHome(ctx.user,null).catch(()=>{});
   if(!activeShopping(ctx))return;
   await clearAccountView();
   state.user=ctx.sessionUser;
   if(state.user)void enter();
   return;
  }
  const listResult=await shoppingRequest(signal=>db.from("shopping_lists")
   .select("*").eq("household_id",ctx.household).order("created_at").abortSignal(signal));
  if(!activeShopping(ctx)||listResult.error)return;
  const previous=state.lists;
  state.lists=listResult.data;
  await saveShoppingHome(ctx);
  if(!activeShopping(ctx))return;
  if(!state.lists.some(list=>list.id===state.currentListId))state.currentListId=state.lists[0]?.id||null;
  const changed=state.lists.filter(list=>!previous.some(old=>old.id===list.id&&old.is_shared===list.is_shared)).map(list=>list.id);
  renderListControls();renderShoppingRecord(ctx);queueShoppingSync(ctx,changed);
 }catch{
  if(activeShopping(ctx)){ctx.failed=true;reportShoppingSync();}
 }finally{
  if(directoryRequest===ctx)directoryRequest=null;
 }
}
