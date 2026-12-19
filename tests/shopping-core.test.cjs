const test=require("node:test");
const assert=require("node:assert/strict");
require("../shopping-core.js");

test("UK date ranges account for British Summer Time",()=>{
 assert.equal(shoppingCore.ukToday(new Date("2026-07-08T23:30:00Z")),"2026-07-09");
 assert.equal(shoppingCore.ukToday(new Date("2026-11-29T23:30:00Z")),"2026-11-29");
});

test("recipe servings scale and Lounge history deduplicates without reordering",()=>{
 const recipe=shoppingCore.importRecipe("https://www.bbcgoodfood.com/recipes/fixture","2 eggs\n200 g flour","Fixture recipe","2");
 assert.deepEqual(shoppingCore.shoppingIngredients(recipe.ingredients,2,4),[
  {name:"eggs",quantity:4},{name:"flour (400 g)",quantity:1},
 ]);
 const message={id:2,created_at:"2026-11-29T12:00:00.000200Z"};
 const predecessor={id:1,created_at:"2026-11-29T12:00:00.000100Z"};
 assert.deepEqual(shoppingCore.mergeMessages([message],[message,predecessor]),[predecessor,message]);
});
test("store category order drops removed categories and appends new ones",()=>{
 assert.deepEqual(shoppingCore.orderedStoreCategories(["Bakery","Removed","Bakery","Other"],["Other","Bakery","New"]),["Bakery","Other","New"]);
 assert.deepEqual(shoppingCore.orderedStoreCategories(null,["Other","Bakery"]),["Other","Bakery"]);
});
