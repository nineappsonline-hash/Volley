import {test} from "node:test";
import assert from "node:assert/strict";
import {validateFounderAccount} from "../src/lib/academy-signup-validation.ts";
import {validateSetupDraft} from "../src/lib/academy-setup-validation.ts";
const account={name:"Test owner",username:"sample_owner",email:"owner@example.invalid",phone:"+201000000000",gender:"female",birth_date:"1988-05-11",password:"example-qa-password",password_confirm:"example-qa-password"};
test("valid founder in both languages and native password constraints",()=>{
  assert.deepEqual(validateFounderAccount(account,false,true,"2027-01-02"),{});
  assert.deepEqual(validateFounderAccount(account,true,true,"2027-01-02"),{});
  assert.ok(validateFounderAccount({...account,password:"1234567",password_confirm:"1234567"},false,true).password);
  assert.ok(validateFounderAccount({...account,password:"ع".repeat(37),password_confirm:"ع".repeat(37)},true,true).password);
  assert.ok(validateFounderAccount({...account,password_confirm:"wrong"},false).password_confirm);
});
test("reject invalid founder identity without altering good fields",()=>{
  for(const [key,bad] of Object.entries({name:" ",username:"bad user",email:"bad",phone:"abc",gender:"",birth_date:"2026-02-30"})){
    assert.ok(validateFounderAccount({...account,[key]:bad},false,true,"2027-01-02")[key]);
  }
  assert.ok(validateFounderAccount({...account,birth_date:"2027-01-03"},true,true,"2027-01-02").birth_date);
});
const empty={coaches:[],slots:[],monthlySessions:"",monthlyPrice:"",tryoutPrice:""};
test("all setup steps optional; zero price valid",()=>{
  assert.equal(validateSetupDraft(empty,true),null);
  assert.equal(validateSetupDraft({...empty,monthlySessions:"8",monthlyPrice:"0",tryoutPrice:"0"},false),null);
});
test("setup preserves partial entries and prevents duplicate slots",()=>{
  assert.equal(validateSetupDraft({...empty,coaches:[{name:"",phone:"0123456789",specialty:""}]},false).step,1);
  assert.equal(validateSetupDraft({...empty,monthlySessions:"8"},true).step,2);
  assert.equal(validateSetupDraft({...empty,slots:[{weekday:1,time:"18:00"},{weekday:1,time:"18:00"}]},false).step,3);
  assert.equal(validateSetupDraft({...empty,slots:[{weekday:1,time:"18:00"},{weekday:2,time:"18:00"}]},false),null);
});
