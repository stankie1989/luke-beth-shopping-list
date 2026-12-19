const { readFileSync } = require("node:fs");
const path = require("node:path");
const { PGlite } = require("@electric-sql/pglite");

const ids = {
 luke: "10000000-0000-4000-8000-000000000001",
 beth: "10000000-0000-4000-8000-000000000002",
 outsider: "10000000-0000-4000-8000-000000000003",
 home: "20000000-0000-4000-8000-000000000001",
 other: "20000000-0000-4000-8000-000000000002",
 main: "30000000-0000-4000-8000-000000000001",
 second: "30000000-0000-4000-8000-000000000002",
 private: "30000000-0000-4000-8000-000000000003",
 milk: "40000000-0000-4000-8000-000000000001",
 apples: "40000000-0000-4000-8000-000000000002",
 bread: "40000000-0000-4000-8000-000000000003",
};
const migration = path.join(__dirname, "../../supabase/migrations/20261129213105_shopping_offline_and_list_sharing.sql");

async function createDatabase(){
 const db=new PGlite();
 await db.exec(readFileSync(path.join(__dirname,"../fixtures/shopping-2.0.5.sql"),"utf8"));
 await db.exec("set check_function_bodies = on");
 await db.query("insert into auth.users values ($1),($2),($3)",[ids.luke,ids.beth,ids.outsider]);
 await db.query("insert into households(id,invite_code,created_by) values ($1,'TESTONLY',$2),($3,'TESTELSE',$4)",[ids.home,ids.luke,ids.other,ids.outsider]);
 await db.query("insert into household_members(household_id,user_id,display_name) values ($1,$2,'Luke'),($1,$3,'Beth'),($4,$5,'Other')",[ids.home,ids.luke,ids.beth,ids.other,ids.outsider]);
 await db.query("delete from shopping_lists where household_id=$1",[ids.home]);
 await db.query("insert into shopping_lists(id,household_id,owner_id,name,is_shared,created_at) values ($1,$2,$3,'Shopping List',true,'2026-01-01'),($4,$2,$3,'Weekend',true,'2026-01-02'),($5,$2,$3,'Private list',false,'2026-01-03')",[ids.main,ids.home,ids.luke,ids.second,ids.private]);
 await db.query("insert into shopping_items(id,household_id,list_id,name,created_by,updated_by) values ($1,$2,$3,'Milk',$4,$4),($5,$2,$3,'Apples',$4,$4),($6,$2,$3,'Bread',$4,$4)",[ids.milk,ids.home,ids.main,ids.luke,ids.apples,ids.bread]);
 await db.query("insert into shopping_list_shares(household_id,list_version,sender_id,recipient_id) values ($1,1,$2,$3)",[ids.home,ids.luke,ids.beth]);
 await db.query("insert into shopping_list_approvals(household_id,list_version,user_id) values ($1,1,$2)",[ids.home,ids.beth]);
 await db.exec(readFileSync(migration,"utf8"));
 await db.exec(readFileSync(path.join(path.dirname(migration),"20261219140601_household_store_layouts.sql"),"utf8"));
 return db;
}

function asUser(db,user,sql,parameters=[]){
 return db.transaction(async tx=>{
  await tx.exec(user?"set local role authenticated":"set local role anon");
  await tx.query("select set_config('request.jwt.claim.sub',$1,true)",[user||""]);
  return tx.query(sql,parameters);
 });
}
async function snapshot(db,user,list,operations=[],household=ids.home,actor=user){
 const result=await asUser(db,user,"select public.shopping_sync_snapshot($1,$2,$3,$4) as value",[actor,household,list,operations]);
 return result.rows[0].value;
}
async function apply(db,user,list,change,household=ids.home,actor=user){
 const result=await asUser(db,user,"select public.shopping_sync_apply($1,$2,$3,$4,$5,$6,$7) as value",
  [actor,household,list,change.id,change.kind,change.item||null,JSON.stringify(change.patch||{})]);
 return result.rows[0].value;
}

module.exports={ids,createDatabase,asUser,snapshot,apply};
