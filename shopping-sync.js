(() => {
 "use strict";

 const emptyAccount=()=>({home:null,lists:{},next:0});
 const emptyList=()=>({snapshot:null,pending:[]});
 let database;

 function openDatabase(){
  if(!database)database=new Promise((resolve,reject)=>{
   const request=indexedDB.open("lb-shopping-sync",1);
   request.onupgradeneeded=()=>request.result.createObjectStore("accounts");
   request.onsuccess=()=>resolve(request.result);
   request.onerror=()=>reject(request.error);
  }).catch(error=>{database=null;throw error;});
  return database;
 }

 async function account(user,change){
  const db=await openDatabase();
  return new Promise((resolve,reject)=>{
   let transaction;
   try{
    transaction=db.transaction("accounts",change?"readwrite":"readonly",{durability:"strict"});
   }catch{
    transaction=db.transaction("accounts",change?"readwrite":"readonly");
   }
   const store=transaction.objectStore("accounts");
   const request=store.get(user);
   let value, failure;
   request.onsuccess=()=>{
    try{
     value=request.result||emptyAccount();
     if(change){change(value);store.put(value,user);}
    }catch(error){failure=error;transaction.abort();}
   };
   transaction.oncomplete=()=>resolve(value);
   transaction.onabort=()=>reject(failure||transaction.error||new Error("Shopping storage was interrupted"));
  });
 }

 function key(household,list){return household+":"+list;}

 function listState(record,household,list){
  return record.lists[key(household,list)]||emptyList();
 }

 function saveHome(user,home){
  return account(user,record=>{
   const visible=new Set((home?.lists||[]).map(list=>key(home.household.id,list.id)));
   for(const [id,list] of Object.entries(record.lists)){
    if(!visible.has(id)){
     list.snapshot=null;
     delete list.privateRules;
     if(!list.pending.length)delete record.lists[id];
    }
   }
   record.home=home;
  });
 }

 function selectList(user,household,id){
  return account(user,record=>{
   if(record.home?.household.id===household)record.home.selected=id;
  });
 }

 function enqueue(user,household,list,operations){
  const at=new Date().toISOString();
  return account(user,record=>{
   if(record.home?.household.id!==household||
       !record.home.lists.some(entry=>entry.id===list))throw new Error("This list is unavailable on this device");
   const scoped=record.lists[key(household,list)]??=emptyList();
   for(const operation of operations){
    scoped.pending.push({...operation,id:crypto.randomUUID(),at,sequence:++record.next});
    if(operation.privateRemember&&operation.itemName){
     scoped.privateRules=(scoped.privateRules||[]).filter(rule=>rule.name!==operation.itemName);
     scoped.privateRules.push({name:operation.itemName,category:operation.patch.category});
    }
   }
  });
 }

 function accept(user,household,list,snapshot,checked){
  return account(user,record=>{
   if(record.home?.household.id!==household||
       !record.home.lists.some(entry=>entry.id===list))return;
   const scoped=record.lists[key(household,list)]??=emptyList();
   if(scoped.pending.some(op=>!checked.includes(op.id)))return;
   if(!scoped.snapshot||BigInt(snapshot.revision)>=BigInt(scoped.snapshot.revision))scoped.snapshot=snapshot;
   const confirmed=new Set(snapshot.confirmed);
   scoped.pending=scoped.pending.filter(op=>!confirmed.has(op.id));
  });
 }

 async function claimNotice(user,household,list,id){
  let claimed=false;
  await account(user,record=>{
   const scoped=listState(record,household,list),share=scoped.snapshot?.share;
   if(share?.id!==id||share.recipient_id!==user||share.dismissed_at||share.approved_at||
      share.list_version!==scoped.snapshot.version||scoped.notified===id||
      scoped.pending.some(op=>op.kind==="dismiss"&&op.patch.share===id))return;
   scoped.notified=id;
   claimed=true;
  });
  return claimed;
 }

 function project(scoped,user,household,list){
  const items=new Map((scoped.snapshot?.items||[]).map(item=>[item.id,item]));
  let share=scoped.snapshot?.share||null;
  for(const op of scoped.pending){
   const item=items.get(op.item);
   if(op.kind==="add"){
    items.set(op.item,{...op.patch,id:op.item,is_bought:false,household_id:household,
     list_id:list,created_by:user,updated_by:user,created_at:op.at,updated_at:op.at});
   }else if(op.kind==="delete"||(op.kind==="clear"&&item?.is_bought))items.delete(op.item);
   else if(op.kind==="patch"&&item){
    const {quantity_delta,remember,...patch}=op.patch;
    if(quantity_delta)patch.quantity=Math.max(1,Math.min(99,item.quantity+quantity_delta));
    items.set(op.item,{...item,...patch,updated_by:user,updated_at:op.at});
   }else if(op.kind==="dismiss"&&share?.id===op.patch.share){
    share={...share,dismissed_at:share.dismissed_at||op.at};
   }
  }
  return {items:[...items.values()],share,activity:scoped.snapshot?.activity||[],
   version:scoped.snapshot?.version,pending:scoped.pending.length,
   itemChanges:scoped.pending.some(op=>["add","delete","clear","patch"].includes(op.kind))};
 }

 function saveStores(user,household,stores){return account(user,record=>{
  if(record.home?.household.id!==household)throw new Error("Household unavailable");
  (record.storePreferences??={})[household]=stores;
 });}
 globalThis.shoppingSync={account,saveHome,selectList,listState,enqueue,accept,claimNotice,project,saveStores};
})();
