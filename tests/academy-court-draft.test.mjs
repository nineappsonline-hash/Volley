import {test} from "node:test";
import assert from "node:assert/strict";
import {makeAcademyCourtDraft,academyCourtIssues,academyCourtSubmission} from "../src/lib/academy-court-draft.ts";

const valid=makeAcademyCourtDraft({
  name:"QA academy training court",sportId:"qa-volleyball",sportName:"Volleyball",
  country:"Egypt",governorate:"Cairo",area:"New Cairo",address:"Synthetic QA street",phone:"01000000000",
  locationLink:"https://maps.example.invalid/court",rentalCost:"400",rentalHours:"1",courtCount:"2",
  photos:["https://playza.example.invalid/api/court-signup/photos?id=qa1"],availability:[{weekday:0,start:"09:00",end:"22:00",court_number:1}],
});
test("new court is optional; required fields have clear section ownership",()=>{
  const issues=academyCourtIssues(makeAcademyCourtDraft());
  assert.ok(issues.some(v=>v.section===0&&v.field==="sportId"));
  assert.ok(issues.some(v=>v.section===1&&v.field==="locationLink"));
  assert.ok(issues.some(v=>v.section===2&&v.field==="photos"));
});
test("valid academy court emits existing private registration payload fields",()=>{
  assert.deepEqual(academyCourtIssues(valid),[]);
  const p=academyCourtSubmission(valid);
  assert.equal(p.sport_id,"qa-volleyball");assert.equal(p.sport_name,"Volleyball");
  assert.equal(p.area,"New Cairo");assert.equal(p.rental_cost,400);assert.equal(p.rental_hours,1);
  assert.equal(p.court_count,2);assert.equal(p.cover_url,valid.photos[0]);assert.equal(p.court_availability?.length,1);
  assert.equal(p.id,undefined);assert.equal(p.approval_status,undefined);assert.equal(p.owner_profile_id,undefined);
});
test("unsafe or incomplete data stays in a draft; extras do not bypass requirements",()=>{
  for(const [field,value] of [["rentalCost",""],["rentalHours","25"],["courtCount","0"],["capacity","0"],["locationLink","https://a:b@example.invalid"],["phone","abc"],["photos",[]],["availability",[]]]){
    assert.ok(academyCourtIssues({...valid,[field]:value}).some(v=>v.field===field),field);
  }
  const p=academyCourtSubmission({...valid,coverUrl:"https://unknown.invalid/image",capacity:"",schoolName:""});
  assert.equal(p.cover_url,valid.photos[0]);assert.equal(p.capacity,null);assert.equal(p.school_name,null);
});
