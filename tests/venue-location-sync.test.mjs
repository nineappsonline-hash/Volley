import test from "node:test";
import assert from "node:assert/strict";
import { matchesVenueLocation, matchesVenueSearch, venueGovernorateOptions, venueCityOptions, venueLocationNames, governorateName, cityName, parentCityName, cityDistrictOptions, venueDistrictOptions, selectedVenueCity, STATES_BY_COUNTRY, CITIES_BY_STATE } from "../src/lib/locations.ts";

const rows = [
  {id:"en", country:"Egypt", governorate:"Cairo", area:"New Cairo", name:"Court 1"},
  {id:"ar", country:"مصر", governorate:"القاهرة", area:"القاهرة الجديدة", name:"Court 2"},
  {id:"mixed", country:"Egypt", governorate:"القاهرة", area:"new  cairo", name:"Court 3"},
  {id:"other", country:"Egypt", governorate:"Cairo", area:"Nasr City"},
  {id:"custom", country:"Egypt", governorate:"Cairo", area:"Custom area"},
  {id:"other-country", country:"United States", governorate:"New York", area:"New Cairo"},
];
test("Arabic and English filters return identical courts without crossing country or city", () => {
  for (const selection of [
    {country:"Egypt", governorate:"Cairo", area:"New Cairo"},
    {country:"مصر", governorate:"القاهرة", area:"القاهرة الجديدة"},
    {country:"Egypt", governorate:"القاهرة", area:"New Cairo"},
    {country:"Egypt", governorate:"all", area:"القاهرة الجديدة"},
  ]) assert.deepEqual(rows.filter(v=>matchesVenueLocation(v, selection)).map(v=>v.id), ["en","ar","mixed"]);
  assert.equal(matchesVenueLocation(rows[3],{country:"Egypt",governorate:"Cairo",area:"القاهرة الجديدة"}),false);
  assert.equal(matchesVenueLocation(rows[4],{country:"Egypt",governorate:"Cairo",area:"custom area"}),true);
  assert.equal(matchesVenueLocation(rows[5],{country:"Egypt",governorate:"all",area:"New Cairo"}),false);
});
test("single stable city and governorate option is shown in the chosen language", () => {
  for (const lang of ["ar","en"]) {
    const govs=venueGovernorateOptions(rows,"Egypt",lang);
    assert.deepEqual(govs.filter(o=>o.value==="Cairo").map(o=>o.label),[lang==="ar"?"القاهرة":"Cairo"]);
    const areas=venueCityOptions(rows,"Egypt","القاهرة",lang);
    assert.deepEqual(areas.filter(o=>o.value==="New Cairo").map(o=>o.label),[lang==="ar"?"القاهرة الجديدة":"New Cairo"]);
    assert.equal(areas.some(o=>o.value==="القاهرة الجديدة" || o.value==="new  cairo"),false);
    assert.equal(areas.some(o=>o.value==="Custom area"),true);
    assert.equal(areas.find(o=>o.value==="New Cairo").search.includes("القاهرة الجديدة"),true);
  }
});
test("venue cards and free-text search display and recognize both languages", () => {
  assert.deepEqual(venueLocationNames(rows[0],"ar"),["مصر","القاهرة","القاهرة الجديدة"]);
  assert.deepEqual(venueLocationNames(rows[1],"en"),["Egypt","Cairo","New Cairo"]);
  for (const v of rows.slice(0,3)) {
    assert.equal(matchesVenueSearch(v,"القاهرة الجديدة"),true);
    assert.equal(matchesVenueSearch(v,"NEW CAIRO"),true);
  }
  assert.equal(matchesVenueSearch(rows[3],"القاهرة الجديدة"),false);
});
test("every known Egyptian city and every bilingual governorate keeps matching its translation", () => {
  for (const [country, states] of Object.entries(STATES_BY_COUNTRY)) {
    for (let i=0; i<states.length-1; i++) {
      if (!/[\u0600-\u06ff]/.test(states[i]) && /[\u0600-\u06ff]/.test(states[i+1])) {
        assert.equal(governorateName(country,states[i+1]).value,states[i]); i++;
      }
    }
  }
  for (const state of STATES_BY_COUNTRY.Egypt.filter(s=>!/[\u0600-\u06ff]/.test(s))) {
    const cities=CITIES_BY_STATE[state]||[];
    for (let i=0;i<cities.length;i+=2) {
      assert.equal(cityName("Egypt",state,cities[i+1]).value,cities[i]);
      assert.equal(cityName("Egypt",state,cities[i],"ar").label,cities[i+1]);
    }
  }
});

test("New Cairo contains its settlements and Rehab without falsely assigning city-only venues", () => {
  const group = [
    ...rows,
    { id:"fifth",country:"Egypt",governorate:"Cairo",area:"5th settlement" },
    { id:"first",country:"مصر",governorate:"القاهرة",area:"التجمع الأول" },
    { id:"third",country:"Egypt",governorate:"Cairo",area:"Third Settlement" },
    { id:"rehab",country:"Egypt",governorate:"Cairo",area:"الرحاب" },
    { id:"shorouk",country:"Egypt",governorate:"Cairo",area:"El Shorouk" },
  ];
  const city = {country:"Egypt", governorate:"Cairo",area:"New Cairo"};
  assert.deepEqual(group.filter(v=>matchesVenueLocation(v,city)).map(v=>v.id),["en","ar","mixed","fifth","first","third","rehab"]);
  assert.deepEqual(group.filter(v=>matchesVenueLocation(v,{...city,area:"التجمع الخامس"})).map(v=>v.id),["fifth"]);
  const cities=venueCityOptions(group,"Egypt","Cairo","ar");
  assert.equal(cities.filter(o=>o.value==="New Cairo").length,1);
  assert.equal(cities.some(o=>["First Settlement","Third Settlement","Fifth Settlement","El Rehab City"].includes(o.value)),false);
  assert.equal(cities.find(o=>o.value==="New Cairo").search.includes("5th settlement"),true);
  assert.equal(venueDistrictOptions(rows,"Egypt","Cairo","New Cairo","ar").length,0);
  assert.equal(venueDistrictOptions(group,"Egypt","Cairo","New Cairo","ar").length,4);
  assert.equal(selectedVenueCity(group,"all","all","Fifth Settlement"),"New Cairo");
  assert.equal(cityDistrictOptions("Egypt","Cairo","New Cairo","ar").length,4);
  assert.equal(parentCityName("Egypt","Giza","6 أكتوبر").value,"6th of October City");
  assert.equal(parentCityName("Egypt","Cairo","El Shorouk").value,"El Shorouk City");
  assert.deepEqual(venueLocationNames(group.find(v=>v.id==="fifth"),"ar"),["مصر","القاهرة","القاهرة الجديدة","التجمع الخامس"]);
  assert.equal(matchesVenueSearch(group.find(v=>v.id==="first"),"New Cairo"),true);
  assert.equal(matchesVenueSearch(group.find(v=>v.id==="fifth"),"5th settlement"),true);
  assert.equal(matchesVenueSearch(group[0],"5th settlement"),false);
});
