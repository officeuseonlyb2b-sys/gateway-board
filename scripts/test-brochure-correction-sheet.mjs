import assert from "node:assert/strict";
import { createServer } from "vite";

const vite = await createServer({ server: { middlewareMode: true }, appType: "custom" });
try {
  const { brochureToday, brochureSeasonForRange, brochureSellingValidityError } = await vite.ssrLoadModule("/src/lib/wizard/brochure-validation.ts");
  const { brochureFieldAvailable, brochureAdultRatePerPerson, resolveBrochureHotelRate, resolveBrochureMealRate } = await vite.ssrLoadModule("/src/lib/brochure-hotel-rates.ts");
  const { brochureAccommodationForOption, brochureAccommodationRoomSummaryRows, brochureDepartureRateScenarios } = await vite.ssrLoadModule("/src/lib/wizard/brochure-accommodation.ts");
  const { calculateMealCostingRows } = await vite.ssrLoadModule("/src/lib/wizard/calc.ts");
  const { emptyDraft } = await vite.ssrLoadModule("/src/lib/wizard/types.ts");
  const { brochureRateValuesForHotel, parseBrochureRateExcelRows, mergeBrochureExcelPeriod } = await vite.ssrLoadModule("/src/lib/hotel-brochure-rates-excel.ts");
  const { eligibleActivitiesForDay, isSelectedLandServiceValid } = await vite.ssrLoadModule("/src/lib/wizard/land-eligibility.ts");
  assert.equal(brochureToday(new Date("2026-12-17T19:00:00Z")), "2026-12-18");
  assert.equal(brochureSeasonForRange("2027-04-01", "2027-09-30"), "summer");
  assert.equal(brochureSeasonForRange("2026-10-01", "2027-03-31"), "winter");
  assert.equal(brochureSeasonForRange("2026-10-01", "2027-07-31", true), "wildlife");
  assert.equal(brochureSeasonForRange("2027-07-31", "2027-08-01", true), undefined);
  assert.equal(brochureSeasonForRange("2027-03-31", "2027-04-01"), undefined);
  assert.match(brochureSellingValidityError({query_type:"Brochure",brochure_validity_from:"2000-01-01",brochure_validity_till:"2099-01-01"}), /today or later/);
  assert.equal(brochureSellingValidityError({query_type:"B2B",brochure_validity_from:"2000-01-01",brochure_validity_till:"2099-01-01"}), undefined);

  const hotel = { id:"h", name:"Hotel", city_id:"city", hotel_type:"Box Building" };
  const rate = { id:"r", hotel_id:hotel.id, rate_basis:"per_night", validity_from:"2027-01-01", validity_to:"2027-03-31", single:3000, double:4000, triple:5400, quad:6400, extra_bed:500, child:0, lunch_rate:350, dinner_rate:550, pricing_basis:{single:"per_room",double:"per_room",triple:"per_room",quad:"per_room",extra_bed:"per_add_on",child:"unverified"} };
  assert.equal(resolveBrochureHotelRate("h","2027-03-31","2027-03-31",[rate],{wildlife:false}).status, "covered");
  assert.equal(resolveBrochureHotelRate("h","2027-04-01","2027-04-01",[rate],{wildlife:false}).status, "uncovered");
  assert.equal(brochureAdultRatePerPerson(rate,"quad"),1600);
  assert.equal(brochureFieldAvailable({...rate,quad:undefined},"quad"),false,"Legacy extra-bed data is not a substitute for a quad rate");
  assert.equal(resolveBrochureMealRate("h","2027-01-01","2027-03-31","lunch",[rate]),350);
  assert.equal(resolveBrochureMealRate("h","2027-03-31","2027-04-01","lunch",[rate]),undefined);
  assert.equal(resolveBrochureMealRate("h","2027-01-01","2027-01-01","dinner",[{...rate,dinner_rate:0}]),0);

  const option = {key:"A",category:"3 Star",selections:[{city_id:"city",routing_day:1,hotel_id:"h",room_id:"room",meal_plan:"CP"}]};
  const draft = {...emptyDraft(),query_type:"Brochure",query_for:"Package",has_dates:true,start_date:"2027-01-02",brochure_validity_from:"2027-01-01",brochure_validity_till:"2027-03-31",hotel_options:[option],routing:[{day:1,city_id:"city",overnight:true},{day:2,city_id:"city",overnight:false}],meal_selections:{"1:city":{lunch:{source:"hotel",hotel_id:"h",per_person_rate:999}}}};
  const db = {hotels:[hotel],cities:[{id:"city",name:"Bhopal"}],brochure_hotel_rates:[rate],rate_plans:[],room_categories:[],restaurants:[]};
  const costing = brochureAccommodationForOption(draft,option,db);
  assert.equal(costing.missing,0);
  assert.equal(costing.quad,1600);
  assert.ok(brochureAccommodationRoomSummaryRows(draft,costing).every(row=>row.key!=="extra_bed"));
  const rows = calculateMealCostingRows(draft,db,"A",2);
  assert.equal(rows[0].per_person,350,"Brochure meal price overrides an old cached normal rate");
  assert.equal(rows[0].total,700);
  assert.equal(calculateMealCostingRows({...draft,query_type:"B2B"},db,"A",2)[0].per_person,999,"Normal quotation rate is unchanged");
  assert.equal(calculateMealCostingRows(draft,{...db,brochure_hotel_rates:[]},"A",2)[0].rate_unavailable,true);

  const sourceRow = {"Hotel ID":"h","Hotel Name":"Hotel",City:"Bhopal",...brochureRateValuesForHotel([rate])};
  const parsed = parseBrochureRateExcelRows([sourceRow], value=>String(value));
  assert.equal(parsed.errors.length,0);
  const imported = mergeBrochureExcelPeriod(undefined,parsed.periods[0],"new");
  assert.equal(imported.quad,6400);
  assert.equal(imported.pricing_basis.quad,"per_room");
  assert.equal(imported.lunch_rate,350);
  assert.equal(imported.dinner_rate,550);

  const routingDay = {day:4,from_city:"Satpura National Park (Madhai)",to_city_ids:["p"],city_id:"p"};
  const activity = {id:"safari",activity_name:"AM Safari",destination_id:"satpura",is_active:true};
  const landDb = {cities:[{id:"s",name:"Satpura National Park (Madhai)"},{id:"p",name:"Pachmarhi"}],destination_cities:[], destination_tours:[],activity_destinations:[{id:"satpura",name:"Satpura National Park (Madhai)"}],activities:[activity]};
  const activityDraft = {...draft,routing:[routingDay],activities:[{id:"line",activity_id:"safari",from_routing_days:[4]}]};
  assert.deepEqual(eligibleActivitiesForDay(activityDraft,routingDay,landDb).map(x=>x.id),["safari"]);
  assert.equal(isSelectedLandServiceValid("activity","safari",4,activityDraft,landDb),true);
  console.log("Correction sheet regression passed: validity, season boundaries, independent quad, brochure meals, normal meal isolation, Excel, origin-city Safari.");
} finally { await vite.close(); }
