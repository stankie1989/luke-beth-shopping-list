const test=require("node:test");
const assert=require("node:assert/strict");
require("fake-indexeddb/auto");
require("../shopping-sync.js");

const home={household:{id:"home"},lists:[{id:"shopping"},{id:"private"}]};
const item={id:"milk",name:"Milk",quantity:1,is_bought:false};
const snapshot=(revision,items,confirmed=[])=>({revision,version:revision,items,confirmed});
const scope=(record,list="shopping")=>shoppingSync.listState(record,"home",list);
const projected=record=>shoppingSync.project(scope(record),"luke","home","shopping");

test("store orders persist only for the account and household",async()=>{
 await shoppingSync.saveHome("store-owner",home);
 const prefs={stores:[{id:"a",name:"First",order:["Bakery","Other"]},{id:"b",name:"Second",order:["Other","Bakery"]}],selected:"b"};
 await shoppingSync.saveStores("store-owner","home",prefs);
 assert.deepEqual((await shoppingSync.account("store-owner")).storePreferences.home,prefs);
 assert.equal((await shoppingSync.account("other-owner")).storePreferences,undefined);
 await assert.rejects(shoppingSync.saveStores("store-owner","another-home",prefs));
});

test("IDB persists queued changes, overlays stale data and never reapplies a confirmed delta",async()=>{
 await shoppingSync.saveHome("luke",home);
 await shoppingSync.accept("luke","home","shopping",snapshot("1",[item]),[]);
 let record=await shoppingSync.enqueue("luke","home","shopping",[
  {kind:"patch",item:"milk",patch:{is_bought:true}},
  {kind:"patch",item:"milk",patch:{quantity_delta:1}},
 ]);
 const [tick,qty]=scope(record).pending;
 record=await shoppingSync.accept("luke","home","shopping",snapshot("2",[{...item,is_bought:true}],[tick.id]),[tick.id,qty.id]);
 assert.equal(projected(record).items[0].is_bought,true);
 assert.equal(projected(record).items[0].quantity,2);
 assert.equal(scope(record).pending.length,1);
 record=await shoppingSync.accept("luke","home","shopping",snapshot("1",[item]),[qty.id]);
 assert.equal(projected(record).items[0].is_bought,true);
 assert.equal(projected(record).items[0].quantity,2);
 record=await shoppingSync.accept("luke","home","shopping",snapshot("3",[{...item,is_bought:true,quantity:2}],[qty.id]),[qty.id]);
 assert.equal(projected(record).items[0].quantity,2);
 assert.equal(scope(record).pending.length,0);
 assert.deepEqual(await shoppingSync.account("luke"),record);
});

test("IDB isolates accounts and protects queued edits when a list becomes inaccessible",async()=>{
 await shoppingSync.saveHome("private-owner",home);
 await shoppingSync.accept("private-owner","home","private",snapshot("0",[{id:"secret",name:"Private"}]),[]);
 await shoppingSync.enqueue("private-owner","home","private",[{kind:"delete",item:"secret",patch:{}}]);
 assert.equal(scope(await shoppingSync.account("another-account"),"private").snapshot,null);
 const record=await shoppingSync.saveHome("private-owner",{...home,lists:[{id:"shopping"}]});
 assert.equal(scope(record,"private").snapshot,null);
 assert.equal(scope(record,"private").pending.length,1);
 await assert.rejects(shoppingSync.enqueue("another-account","home","private",[{kind:"delete",item:"secret",patch:{}}]));
});

test("an in-flight snapshot waits if another tab may have submitted a newly queued operation",async()=>{
 await shoppingSync.saveHome("tab-owner",home);
 await shoppingSync.accept("tab-owner","home","shopping",snapshot("1",[item]),[]);
 const pending=await shoppingSync.enqueue("tab-owner","home","shopping",[{kind:"patch",item:"milk",patch:{quantity_delta:1}}]);
 const id=scope(pending).pending[0].id;
 const raced=await shoppingSync.accept("tab-owner","home","shopping",snapshot("2",[{...item,quantity:2}]),[]);
 assert.equal(projected(raced).items[0].quantity,2);
 assert.equal(scope(raced).snapshot.revision,"1");
 const confirmed=await shoppingSync.accept("tab-owner","home","shopping",snapshot("2",[{...item,quantity:2}],[id]),[id]);
 assert.equal(projected(confirmed).items[0].quantity,2);
});
