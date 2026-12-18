import assert from 'node:assert/strict';
import { createServer } from 'vite';
const vite = await createServer({server:{middlewareMode:true},appType:'custom'});
try {
const {emptyDraft} = await vite.ssrLoadModule('/src/lib/wizard/types.ts');
const {buildRateSheet} = await vite.ssrLoadModule('/src/lib/wizard/costsheet.ts');
const {brochureAccommodationForOption,brochureAccommodationRoomSummaryRows,brochureDepartureRateScenarios} = await vite.ssrLoadModule('/src/lib/wizard/brochure-accommodation.ts');
const hotel = {id:'hotel', name:'Test hotel', city_id:'g'};
const rate = {hotel_id:hotel.id, rate_basis:'per_night', season_category:'winter',
  validity_from:'2026-10-01', validity_to:'2027-03-31',
  single:3025, double:3575, extra_bed:1265, triple:0, child:0,
  pricing_basis:{single:'per_room',double:'per_room',extra_bed:'per_person',triple:'unverified',child:'unverified'}};
const option = {key:'A',category:'3 Star', selections:[{city_id:'g',routing_day:1,hotel_id:'hotel',room_id:'',meal_plan:'CP',no_hotel:false}]};
const draft = {...emptyDraft(),query_type:'Brochure',query_for:'Package',has_dates:false,
  brochure_validity_from:'2027-01-01',brochure_validity_till:'2027-03-31',pax_mode:'range',pax_min:2,pax_max:2,pax_range:'2-2',
  hotel_options:[option],routing:[{day:1,city_id:'g',overnight:true,date:''},{day:2,city_id:'g',overnight:false,date:''}],
  transport:[{id:'line',travel_id:'car',vehicles:1,rate_mode:'total',total_rate:9000,per_route_rates:[]}],children:[]};
const db={hotels:[hotel],brochure_hotel_rates:[rate],cities:[],room_categories:[],rate_plans:[],travel_options:[{id:'car',vehicle_type:'Car',min_pax:1,max_pax:6}],meals:[],activities:[],entrances:[],guides:[],miscellaneous_items:[]};
const cost=brochureAccommodationForOption(draft,option,db);
assert.equal(cost.missing,0);
assert.equal(cost.single,3025);
assert.equal(cost.double,1787.5);
const summary=brochureAccommodationRoomSummaryRows(draft,cost);
for (const key of ['single','double']) assert.equal(summary.find(x=>x.key===key).incomplete,false);
assert.equal(summary.find(x=>x.key==='triple').incomplete,true);
assert.ok(!summary.some(x=>x.key==='extra_bed' || x.key==='child'), 'Extra bed is not a Brochure charge; children absent from this draft.');
const rows=(d,source=db,o=option)=>buildRateSheet(d,source,o,d.transport).flatMap(g=>g.rows);
const [row]=rows(draft);
assert.ok(row.transport>0 && row.pkg_double>row.transport);
assert.deepEqual(row.unavailableRooms,['triple','quad']);
assert.equal(row.pkg_triple,0);
const [land]=rows({...draft,query_for:'Land Part'},{...db,brochure_hotel_rates:[]});
assert.equal(land.transport,row.transport);
assert.equal(land.pkg_double,land.transport);
const own={...option,selections:[{...option.selections[0],no_hotel:true,hotel_id:'',accommodation_status:'own_arrangement'}]};
const [self]=rows({...draft,hotel_options:[own]},db,own);
assert.equal(self.noHotelCharge,true);
assert.equal(self.pkg_single,land.transport);
const [gap]=rows(draft,{...db,brochure_hotel_rates:[]});
assert.equal(gap.transport,land.transport);
assert.equal(gap.unavailableRooms.length,4);
const next={...rate,validity_from:'2027-04-01',validity_to:'2027-06-30',single:4100};
const split=brochureDepartureRateScenarios({...draft,brochure_validity_till:'2027-04-03'},{...db,brochure_hotel_rates:[next,rate]});
assert.deepEqual(split.map(b=>[b.validity_from,b.options.A.single]),[['2027-01-01',3025],['2027-04-01',4100]]);
assert.equal(rows({...draft,children:[{age:7}]})[0].unavailableRooms.length,4);
console.log('PASS partial rates, independent transport, own stay, gaps, seasons and children');

} finally { await vite.close(); }
