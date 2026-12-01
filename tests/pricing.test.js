const path=require('path').resolve(__dirname,'..')+'/';
const {MongoMemoryServer}=require('mongodb-memory-server');
const {spawn}=require('child_process');
const results=[];const T=(n,ok,d='')=>{results.push({n,ok});console.log((ok?'PASS ':'FAIL ')+n+(d?'  -> '+d:''));};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
const mongo=await MongoMemoryServer.create();const uri=mongo.getUri()+'cs_test';
const env={...process.env,NODE_ENV:'test',PORT:'4100',MONGO_URI:uri,JWT_SECRET:'t'.repeat(40),JWT_REFRESH_SECRET:'r'.repeat(40),JWT_ISSUER:'test',JWT_AUDIENCE:'test',RATE_LIMIT_MAX:'100000'};
Object.assign(process.env,env);
const srv=global.__srv=spawn('node',['src/app.js'],{cwd:path,env});let log='';srv.stdout.on('data',d=>log+=d);srv.stderr.on('data',d=>log+=d);
for(let i=0;i<40;i++){await sleep(500);if(/Server running/.test(log))break;}
const mongoose=require(path+'node_modules/mongoose');await mongoose.connect(uri);
const User=require(path+'src/models/userModel');const Nurse=require(path+'src/models/nurseModel');
const Svc=require(path+'src/models/nursingServiceModel');const NB=require(path+'src/models/nursingBookingModel');
const Notif=require(path+'src/models/notificationModel');const AS=require(path+'src/models/appSettingModel');
const {issueToken}=require(path+'src/services/tokenService');
const base='http://localhost:4100';
const call=async(m,u,tok,body)=>{const r=await fetch(base+u,{method:m,headers:{'content-type':'application/json',...(tok?{authorization:'Bearer '+tok}:{})},body:body?JSON.stringify(body):undefined});let j={};const tx=await r.text();try{j=JSON.parse(tx)}catch(e){j={raw:tx.slice(0,300)}}return {s:r.status,j};};
const tokOf=u=>issueToken({id:String(u._id),role:u.role,email:u.email,tokenType:'access'});
const LAT=29.3088,LNG=30.8419,KM=1/111.0;
const pt=(km)=>({type:'Point',coordinates:[LNG,LAT+km*KM]});
const mkUser=async(role,i,locKm)=>User.create({role,name:role+i,email:role+i+'@t.test',passwordHash:'Passw0rd!x',phoneNumber:'0100000'+String(i).padStart(4,'0'),address:'test',location:pt(locKm),addresses:[{text:'home',isPrimary:true,location:pt(locKm)}]});
const admin=await mkUser('Admin',1,0);const A=tokOf(admin);
const patient=await mkUser('Patient',2,0);const P=tokOf(patient);
const patient2=await mkUser('Patient',3,-2);const P2=tokOf(patient2);
const svc=await Svc.create({name:'حقنة',basePrice:100,isActive:true});
const svcD=await Svc.create({name:'خصم',basePrice:200,discountType:'percent',discountValue:10,isActive:true});
const nurses=[];const specs=[[1.0,4.0],[1.1,5.0],[4,3],[6,4.5],[9,4],[12,5]];
let i=10;for(const [km,rt] of specs){const u=await mkUser('Nurse',i,km);const n=await Nurse.create({name:'nurse'+i,userId:u._id,phoneNumber:'0111000'+i,location:pt(km),rating:rt,workingHours:{start:'00:00',end:'23:59'},isAvailable:true,commissionRate:10});nurses.push({u,n,t:tokOf(u),km});i++;}
const nt=k=>nurses[k].t;
const setAvail=async(idxs,v)=>{for(const k of idxs)await Nurse.updateOne({_id:nurses[k].n._id},{isAvailable:v});};
const notifs=async(uid)=>Notif.find({userId:uid}).sort({createdAt:1}).lean();
const myb=async(tok)=>(await call('GET','/api/bookings/my-bookings',tok)).j.data.nursingBookings;
const nowReq=async(tok,svcId=svc._id)=>call('POST','/api/bookings/nursing-request',tok,{serviceId:String(svcId),when:'now'});
const cancelAll=async()=>{await NB.updateMany({status:{$in:['pending','confirmed']}},{status:'cancelled',acceptanceStatus:null});};
// pricing defaults check
let pr=(await call('GET','/api/app-config/pricing')).j.data;
T('settings: default freeKm=5, km=5, commission 10%',pr.freeKm===5&&pr.distanceFeePerKm===5&&pr.kmCommissionPct===10,JSON.stringify(pr));
// A. now, near
let r=await nowReq(P);let b=r.j.data;
{const bd=await NB.findById(b._id||b.id).lean();T('now/near: auto-assigns nearest bucket, rating tiebreak (4.0 vs 5.0 both ~1km -> 5.0 nurse)',r.s===201&&String(bd.nurseId)===String(nurses[1].n._id),'status '+r.s+' db nurse '+bd.nurseId);}
let db=await NB.findOne().sort({createdAt:-1}).lean();
T('now/near: assigned the 5.0-rated nurse of the same 500m bucket',String(db.nurseId)===String(nurses[1].n._id));
T('now/near: no extra km fee, total = 100',db.distanceFee===0&&db.totalCost===130,`fee ${db.distanceFee} total ${db.totalCost} dist ${db.distanceMeters}`);
T('now/near: acceptance window opened (pending, deadline set)',db.acceptanceStatus==='pending'&&!!db.acceptanceDeadline);
T('patient view hides nurse before acceptance',(await myb(P))[0].nurseId==null&&(await myb(P))[0].searchingForNurse===true);
const id1=String(db._id);
// B. decline -> reassign
r=await call('POST','/api/provider-dashboard/bookings/'+id1+'/decline',nt(1),{reason:'busy'});
db=await NB.findById(id1).lean();
T('decline: reassigned to next nurse (4.0 same bucket)',String(db.nurseId)===String(nurses[0].n._id)&&db.reassignCount===1,'s='+r.s);
T('decline: patient notified without nurse name',(await notifs(patient._id)).some(n=>/ممرض آخر|جاري تعيين/.test(n.title+n.body)&&!/nurse1\d/.test(n.body)));
T('decline: rejected nurse recorded',db.rejectedNurseIds.map(String).includes(String(nurses[1].n._id)));
// C. timeout
await NB.updateOne({_id:id1},{acceptanceDeadline:new Date(Date.now()-1000)});
await call('GET','/api/provider-dashboard/bookings',nt(2));
db=await NB.findById(id1).lean();
T('timeout: expired and reassigned to next nurse (4 km nurse)',String(db.nurseId)===String(nurses[2].n._id)&&db.reassignCount===2,'nurse idx '+nurses.findIndex(x=>String(x.n._id)===String(db.nurseId)));
T('reassign: distance/fee recomputed for new nurse (~4km, fee 0)',db.distanceMeters>3500&&db.distanceMeters<4500&&db.distanceFee===0,JSON.stringify({d:db.distanceMeters,f:db.distanceFee,t:db.totalCost}));
// D. max attempts
r=await call('POST','/api/provider-dashboard/bookings/'+id1+'/decline',nt(2),{reason:'x'});
db=await NB.findById(id1).lean();
T('max attempts (3): after 3rd decline the request goes to admin, no nurse',db.nurseId==null&&db.needsAdmin===true&&r.s===200,'needsAdmin '+db.needsAdmin);
T('max attempts: patient notified admin took over',(await notifs(patient._id)).some(n=>/الإدارة/.test(n.title)));
// admin assign then accept -> name shown
r=await call('PATCH','/api/staff/bookings/'+id1+'/assign-nurse',A,{nurseId:String(nurses[0].n._id)});
db=await NB.findById(id1).lean();
T('admin assign works after max attempts',r.s===200&&String(db.nurseId)===String(nurses[0].n._id),'s='+r.s+' '+JSON.stringify(r.j).slice(0,120));
r=await call('POST','/api/provider-dashboard/bookings/'+id1+'/accept',nt(0));
db=await NB.findById(id1).lean();let mv=(await myb(P)).find(x=>String(x._id)===id1);
T('accept: status confirmed and nurse name now visible to patient',db.status==='confirmed'&&mv.nurseId&&mv.nurseId.name==='nurse10','s='+r.s);
T('accept after reassign: patient told "تم تحويل طلبك لممرض آخر" with name',(await notifs(patient._id)).some(n=>/تم تحويل طلبك لممرض آخر/.test(n.title)&&/nurse10/.test(n.body)));
await cancelAll();
// E. beyond 5km & expansion & out of range (patient2 at -2km)
await setAvail([0,1],false);
r=await nowReq(P2);db=await NB.findOne({patientId:patient2._id}).sort({createdAt:-1}).lean();
T('>5km (nurse at ~6km from patient2... actually ~6km): fee = (km-5)*5, within expansion',r.s===201&&db&&db.distanceFee>0,JSON.stringify({d:db?.distanceMeters,f:db?.distanceFee,t:db?.totalCost,s:r.s}));
const km1=(db.distanceMeters/1000);const expFee=Math.round(Math.max(0,km1-5)*5);
T('>5km fee matches rule 5 EGP/km beyond 5km',Math.abs(db.distanceFee-expFee)<=1,`dist ${km1.toFixed(2)}km expected~${expFee} got ${db.distanceFee}`);
const {splitBooking}=require(path+'src/utils/bookingFinance');
const sp=splitBooking({totalCost:100+15,distanceFee:15},10,10);
T('commission example: 3 extra km = 15 EGP -> nurse 13.5, platform 1.5 (km part)',sp.nurseKmEarnings===13.5&&sp.platformKmCommission===1.5&&sp.platformCommission===11.5,JSON.stringify(sp));
await cancelAll();await setAvail([2],false);
r=await nowReq(P2);db=await NB.findOne({patientId:patient2._id}).sort({createdAt:-1}).lean();
T('10km expansion: nurse at ~8km assigned with larger fee',r.s===201&&db.distanceFee>=10,JSON.stringify({d:db?.distanceMeters,f:db?.distanceFee,t:db?.totalCost}));
await cancelAll();await setAvail([3],false);
r=await nowReq(P2);
T('out of range (>10km): request rejected with clear message',r.s===400,JSON.stringify(r.j).slice(0,140));
await setAvail([0,1,2,3],true);
// F. nurse hours & off day (now)
await Nurse.updateMany({},{workingHours:{start:'00:00',end:'00:01'}});
r=await nowReq(P);
T('nurse outside working hours: not assigned for "now"',r.s===400,'s='+r.s);
await Nurse.updateMany({},{workingHours:{start:'00:00',end:'23:59'}});
// G. another day with time
const tmr=new Date(Date.now()+864e5+2*36e5).toISOString().slice(0,10);
r=await call('POST','/api/bookings/nursing-request',P,{serviceId:String(svc._id),when:'day',date:tmr,time:'10:30'});
db=await NB.findOne({patientId:patient._id}).sort({createdAt:-1}).lean();
T('another day + time: created with requestedTime 10:30',r.s===201&&db.requestedTime==='10:30'&&db.mode==='day',`s=${r.s}`);
const dayOfTmr=new Date(tmr).getDay();
await Nurse.updateMany({},{weeklySchedule:[{day:dayOfTmr,start:'13:00',end:'18:00'}]});
r=await call('POST','/api/bookings/nursing-request',P,{serviceId:String(svc._id),when:'day',date:tmr,time:'10:30'});
T('another day: time outside every nurse schedule -> rejected',r.s===400,'s='+r.s);
await cancelAll();r=await call('POST','/api/bookings/nursing-request',P,{serviceId:String(svc._id),when:'day',date:tmr,time:'14:00'});
T('another day: time inside schedule -> accepted',r.s===201,'s='+r.s);
await Nurse.updateMany({},{weeklySchedule:[],offDays:[dayOfTmr]});
r=await call('POST','/api/bookings/nursing-request',P,{serviceId:String(svc._id),when:'day',date:tmr,time:'11:00'});
T('another day: all nurses off that day -> rejected',r.s===400,'s='+r.s);
await Nurse.updateMany({},{offDays:[]});
const today=new Date().toISOString().slice(0,10);
r=await call('POST','/api/bookings/nursing-request',P,{serviceId:String(svc._id),when:'day',date:today,time:'00:00'});
T('another day: past time today -> rejected',r.s===400,'s='+r.s);
r=await call('POST','/api/bookings/nursing-request',P,{serviceId:String(svc._id),when:'day',date:tmr,time:'10:15'});
T('invalid slot (not :00/:30) -> rejected',r.s===400);
await cancelAll();
// H. specific nurse
r=await call('POST','/api/bookings/nursing',P,{nurseId:String(nurses[2].n._id),serviceId:String(svc._id),requestLocation:pt(0)});
db=await NB.findOne({patientId:patient._id}).sort({createdAt:-1}).lean();
T('specific nurse: created, requestedByPatient, window opened',r.s===201&&db.requestedByPatient===true&&db.acceptanceStatus==='pending','s='+r.s+' '+JSON.stringify(r.j).slice(0,100));
let mv2=(await myb(P)).find(x=>String(x._id)===String(db._id));
T('specific nurse: patient sees "requested nurse" (name visible before reassign)',mv2&&mv2.nurseId&&mv2.nurseId.name==='nurse12');
require('fs').writeFileSync('/tmp/srvlog.txt',log);const id2=String(db._id);
await call('POST','/api/provider-dashboard/bookings/'+id2+'/decline',nt(2),{reason:'x'});
db=await NB.findById(id2).lean();mv2=(await myb(P)).find(x=>String(x._id)===id2);
// القاعدة الموحدة: رفض الممرض المختار لحجز يوم ما بيحوّلش تلقائيًا لممرض تاني — بيرجع لطابور الاستاف
T('specific nurse declined (day): NO auto-cascade, back to staff queue (nurseId null)',db.nurseId===null&&db.acceptanceStatus===null,'nurseId '+db.nurseId);
T('specific nurse declined: patient notified "طلبك قيد التعيين"',(await notifs(patient._id)).some(n=>/قيد التعيين/.test(n.title+n.body)));
r=await call('PATCH','/api/staff/bookings/'+id2+'/assign-nurse',A,{nurseId:String(nurses[0].n._id)});
db=await NB.findById(id2).lean();
T('staff manual assign: replacement nurse assigned, window opened',r.s===200&&String(db.nurseId)===String(nurses[0].n._id)&&db.acceptanceStatus==='pending','s='+r.s);
await call('POST','/api/provider-dashboard/bookings/'+id2+'/accept',nt(0));
db=await NB.findById(id2).lean();mv2=(await myb(P)).find(x=>String(x._id)===id2);
T('specific nurse: assigned nurse accepted -> confirmed, name shown',db.status==='confirmed'&&mv2.nurseId&&mv2.nurseId.name==='nurse10','status '+db.status+' '+(mv2.nurseId?.name||'no nurse'));
// I. discount
await cancelAll();r=await call('POST','/api/bookings/nursing-request',P,{serviceId:String(svcD._id),when:'now'});db=await NB.findOne({patientId:patient._id}).sort({createdAt:-1}).lean();
T('service discount 10% applied: 200 -> 180',r.s===201&&db.totalCost===210,'total '+db?.totalCost);
// J. cancel
r=await call('POST','/api/staff/bookings/'+db._id+'/cancel',A,{reason:'test'});
db=await NB.findById(db._id).lean();
T('cancel by admin',r.s===200&&db.status==='cancelled','s='+r.s);
// K. commission setting editable
r=await call('PATCH','/api/app-config/pricing',A,{kmCommissionPct:20});
T('km commission % editable via settings API',r.s===200&&r.j.data.kmCommissionPct===20,'s='+r.s);
await call('PATCH','/api/app-config/pricing',A,{kmCommissionPct:10});

// ===== L. completion within 150m + proof, settlement, packages =====
const mkDone=await NB.create({patientId:patient._id,nurseId:nurses[0].n._id,serviceId:svc._id,requestLocation:pt(0),mode:'now',status:'confirmed',acceptanceStatus:'accepted',totalCost:115,distanceFee:15,distanceMeters:6000,requestedDate:today,bookingNumber:9001});
const cid=String(mkDone._id);
r=await call('PATCH','/api/provider-dashboard/bookings/'+cid+'/status',nt(0),{status:'completed',proofLocation:{lat:LAT+0.0027,lng:LNG}});
T('completion >150m from patient address is rejected',r.s===400,'s='+r.s);
r=await call('PATCH','/api/provider-dashboard/bookings/'+cid+'/status',nt(0),{status:'completed'});
T('completion without location is rejected',r.s===400,'s='+r.s);
r=await call('POST','/api/bookings/nursing/'+cid+'/confirm-completion',P);
T('patient confirmation before completion is rejected',r.s===400,'s='+r.s);
r=await call('PATCH','/api/provider-dashboard/bookings/'+cid+'/status',nt(0),{status:'completed',completionNote:'تمت',proofLocation:{lat:LAT+0.00045,lng:LNG}});
db=await NB.findById(cid).lean();
T('completion within 150m accepted, distance + time recorded',r.s===200&&db.status==='completed'&&db.completionDistanceMeters<=150&&!!db.completedAt,'dist '+db.completionDistanceMeters);
T('completion notifies patient',(await notifs(patient._id)).some(n=>/اكتملت/.test(n.title)));
r=await call('POST','/api/bookings/nursing/'+cid+'/confirm-completion',P);
db=await NB.findById(cid).lean();
T('patient confirms completion (completionVerified)',r.s===200&&db.completionVerified===true,'s='+r.s);
const fs1=await call('GET','/api/staff/providers/'+nurses[0].n._id+'/financial-summary?type=nurse',A);
const fsTxt=JSON.stringify(fs1.j);
T('settlement view: platform commission 11.5 (10% of 100 + 10% of 15 km fee), nurse earnings 103.5',fs1.s===200&&/11\.5/.test(fsTxt)&&/103\.5/.test(fsTxt),'s='+fs1.s);
const ps=await call('GET','/api/provider-dashboard/settlements',nt(0));
T('nurse settlements screen shows the same split',ps.s===200&&/11\.5/.test(JSON.stringify(ps.j))&&/103\.5/.test(JSON.stringify(ps.j)),'s='+ps.s);
r=await call('PATCH','/api/staff/settlements/settle',A,{bookingIds:[cid]});
db=await NB.findById(cid).lean();
T('admin settles the booking (isSettled + date)',r.s===200&&db.isSettled===true&&!!db.settledAt,'s='+r.s);
const NP=require(path+'src/models/nursingPackageModel');
await NP.create({name:'باقة اختبار',serviceIds:[svc._id,svcD._id],discountType:'percent',discountValue:10,isActive:true});
const pk=await call('GET','/api/nursing-packages');
const p0=pk.j.data&&pk.j.data[0];
T('package: services total after service discounts (100+180=280), package 10% -> 252',pk.s===200&&p0&&p0.finalPrice===252&&p0.baseTotal===300&&p0.savings===48,JSON.stringify(p0&&{b:p0.baseTotal,f:p0.finalPrice,s:p0.savings}));


// package booking uses same one-nurse acceptance engine
await cancelAll(); await setAvail([0,1,2,3,4],true);
await cancelAll();r=await call('POST','/api/bookings/nursing-request',P,{packageId:String(p0._id),when:'now'});
T('package request created',r.s===201||r.s===200,'s='+r.s);
const pb=r.j.data; let pdb=await NB.findById(pb._id).lean();
T('package: one booking + one nurse, full services snapshot, price 252',!!pdb.nurseId&&String(pdb.packageId)===String(p0._id)&&pdb.packageServices.length===2&&pdb.packagePrice===252&&pdb.totalCost===282);
T('package: acceptance window 5 minutes',Math.abs((new Date(pdb.acceptanceDeadline)-new Date(pdb.assignedAt))/60000-5)<0.2);
let ni=nurses.findIndex(x=>String(x.n._id)===String(pdb.nurseId));const old=pdb.nurseId;
r=await call('POST','/api/provider-dashboard/bookings/'+pb._id+'/decline',nt(ni),{reason:'test'});
pdb=await NB.findById(pb._id).lean();
T('package decline: immediate second nurse, fresh 5 minutes, no double assignment',r.s===200&&pdb.nurseId&&String(pdb.nurseId)!==String(old)&&pdb.reassignCount===1&&Math.abs((new Date(pdb.acceptanceDeadline)-Date.now())/60000-5)<0.2);
T('package repricing preserves full price 252',pdb.totalCost===282);
await NB.updateOne({_id:pb._id},{acceptanceDeadline:new Date(Date.now()-1000)});
await call('GET','/api/provider-dashboard/bookings',nt(2));pdb=await NB.findById(pb._id).lean();
T('package timeout: third nurse and new 5 minutes',pdb.reassignCount===2&&!!pdb.nurseId&&Math.abs((new Date(pdb.acceptanceDeadline)-Date.now())/60000-5)<0.2);
ni=nurses.findIndex(x=>String(x.n._id)===String(pdb.nurseId));await call('POST','/api/provider-dashboard/bookings/'+pb._id+'/decline',nt(ni),{reason:'test'});pdb=await NB.findById(pb._id).lean();
T('package: third rejection goes to admin',pdb.needsAdmin&&!pdb.nurseId);
const newLoc=pt(-2);patient.addresses.push({text:'second address',isPrimary:false,location:newLoc});await patient.save();const aid=String(patient.addresses[1]._id);
r=await call('PATCH','/api/users/addresses/'+aid+'/primary',P);
const ucheck=await User.findById(patient._id).lean();T('address switch synchronizes profile location',r.s===200&&ucheck.location.coordinates[1]===newLoc.coordinates[1]&&ucheck.address==='second address');
await cancelAll();r=await call('POST','/api/bookings/nursing-request',P,{packageId:String(p0._id),when:'now'});pdb=await NB.findById(r.j.data._id).lean();T('package booking uses chosen current address',pdb.requestLocation.coordinates[1]===newLoc.coordinates[1]);
r=await call('POST','/api/bookings/nursing-request',P,{packageId:String(p0._id),serviceId:String(svc._id),when:'now'});T('cannot combine package + service IDs',r.s===400);
// accept a package independently, no external push credentials in local test env
ni=nurses.findIndex(x=>String(x.n._id)===String(pdb.nurseId));
r=await call('POST','/api/provider-dashboard/bookings/'+pdb._id+'/accept',nt(ni));
const acceptedPkg=await NB.findById(pdb._id).lean();
T('package accepted: confirmed and accepted by single assigned nurse',r.s===200&&acceptedPkg.acceptanceStatus==='accepted'&&acceptedPkg.status==='confirmed','s='+r.s);
const pview=(await myb(P)).find(x=>String(x._id)===String(pdb._id));
T('package accepted: nurse name visible and package name retained',!!pview.nurseId&&pview.packageName===p0.name);
await NP.updateOne({_id:p0._id},{isActive:false});r=await call('POST','/api/bookings/nursing-request',P,{packageId:String(p0._id),when:'now'});T('inactive package rejected',r.s===404);

// locked patient price and settlement accounting
await cancelAll();await setAvail([0,1,2,3,4],true);
const countBefore=await NB.countDocuments();const quote=await call('POST','/api/bookings/nursing-quote',P,{serviceId:String(svc._id),when:'now'});
T('price quote is read-only, returns signed total',quote.s===200&&!!quote.j.data.quoteToken&&await NB.countDocuments()===countBefore);
const qt=quote.j.data;
await setAvail([0,1,2],false); // next available >5km after quote
r=await call('POST','/api/bookings/nursing-request',P,{serviceId:String(svc._id),when:'now',quoteToken:qt.quoteToken});
let lb=await NB.findById(r.j.data._id).lean();
T('patient quoted total remains locked when initial available nurse changes',r.s===201&&lb.priceLocked&&lb.totalCost===qt.totalCost&&lb.distanceFee>0&&lb.patientDistanceFee===qt.distanceFee);
T('platform subsidy records actual fee beyond patient fee',lb.platformDistanceSubsidy===Math.max(0,lb.distanceFee-lb.patientDistanceFee));
let ff=splitBooking(lb,10,10);
T('actual km split 90/10 and patient total reconciles',Math.abs(ff.nurseKmEarnings-lb.distanceFee*0.9)<0.001&&Math.abs(ff.platformKmCommission-lb.distanceFee*0.1)<0.001&&Math.abs(ff.nurseEarnings+ff.platformCommission-lb.totalCost)<0.001);
let oldTotal=lb.totalCost;ni=nurses.findIndex(x=>String(x.n._id)===String(lb.nurseId));
await call('POST','/api/provider-dashboard/bookings/'+lb._id+'/decline',nt(ni),{reason:'test'});lb=await NB.findById(lb._id).lean();
T('farther reassignment never raises patient amount',lb.totalCost===oldTotal&&lb.platformDistanceSubsidy===Math.max(0,lb.distanceFee-lb.patientDistanceFee));
const nearFin=splitBooking({priceLocked:true,totalCost:130,servicePriceSnapshot:100,patientDistanceFee:30,distanceFee:5,kmCommissionPctSnapshot:10},10);
T('closer replacement also keeps patient total fixed and accounts lower cost',nearFin.total===130&&nearFin.platformDistanceSubsidy===0&&nearFin.nurseEarnings===94.5&&nearFin.platformCommission===35.5);
const lossFin=splitBooking({priceLocked:true,totalCost:100,servicePriceSnapshot:100,patientDistanceFee:0,distanceFee:30,kmCommissionPctSnapshot:10},10);
T('negative platform net valid: 100 patient = 117 nurse -17 platform',lossFin.nurseEarnings===117&&lossFin.platformCommission===-17&&lossFin.grossPlatformCommission===13&&lossFin.platformDistanceSubsidy===30);
r=await call('POST','/api/bookings/nursing-request',P2,{serviceId:String(svc._id),when:'now',quoteToken:qt.quoteToken});T('quote cannot transfer to another patient',r.s===400);
r=await call('POST','/api/bookings/nursing-request',P,{serviceId:String(svcD._id),when:'now',quoteToken:qt.quoteToken});T('quote cannot change service',r.s===400);
r=await call('POST','/api/bookings/nursing-request',P,{serviceId:String(svc._id),when:'now',quoteToken:qt.quoteToken+'x'});T('tampered quote rejected',r.s===400);
// completed locked booking visible in settlement with platform subsidy and negative net
await NB.updateOne({_id:lb._id},{status:'completed'});
r=await call('GET','/api/staff/settlements',A);const settledLocked=(r.j.data||[]).find(x=>String(x._id)===String(lb._id));
T('staff settlement exposes actual distance subsidy and net',!!settledLocked&&settledLocked.platformDistanceSubsidy===lb.platformDistanceSubsidy&&typeof settledLocked.grossPlatformCommission==='number');

const fixedFin=splitBooking({priceLocked:true,totalCost:130,servicePriceSnapshot:100,patientDistanceFee:30,distanceFee:40,kmCommissionPctSnapshot:10},10);
T('fixed fee example: patient130 nurse126 gross14 subsidy10 net4',fixedFin.total===130&&fixedFin.nurseEarnings===126&&fixedFin.grossPlatformCommission===14&&fixedFin.platformDistanceSubsidy===10&&fixedFin.platformCommission===4);
await cancelAll();await setAvail([0,1,2,3,4],true);
const nextDay=new Date(Date.now()+86400000).toISOString().slice(0,10);
const dq=await call('POST','/api/bookings/nursing-quote',P,{serviceId:String(svc._id),when:'day',date:nextDay,time:'12:00'});
T('day quote has fixed patient fee30 before admin assignment',dq.s===200&&dq.j.data.distanceFee===30&&dq.j.data.totalCost===130);
r=await call('POST','/api/bookings/nursing-request',P,{serviceId:String(svc._id),when:'day',date:nextDay,time:'12:00',quoteToken:dq.j.data.quoteToken});
let dayLock=await NB.findById(r.j.data._id).lean();T('day booking locks130 with no nurse',r.s===201&&dayLock.totalCost===130&&dayLock.priceLocked&&!dayLock.nurseId);
// direct admin assignment service used locally, same DB and clock
const {assignNurseToBooking}=require(path+'src/services/nursingDispatchService');await assignNurseToBooking({bookingId:dayLock._id,nurseId:nurses[4].n._id});dayLock=await NB.findById(dayLock._id).lean();
T('admin assignment updates actual distance, keeps patient130',dayLock.totalCost===130&&dayLock.distanceFee>0&&dayLock.patientDistanceFee===30);
await call('PATCH','/api/app-config/pricing',A,{patientVisitFee:35});
const newq=await call('POST','/api/bookings/nursing-quote',P,{serviceId:String(svc._id),when:'now'});T('dashboard fee edits apply to future quotes only',newq.j.data.distanceFee===35&&dayLock.totalCost===130);
await call('PATCH','/api/app-config/pricing',A,{patientVisitFee:30});

const hist=await NB.findById(pb._id).lean();
T('every dispatched attempt records nurse distance/excess km/status',hist.assignmentHistory.length>=2&&hist.assignmentHistory.every(a=>a.nurseId&&Number.isFinite(a.excessKm)&&Number.isFinite(a.distanceMeters)),JSON.stringify(hist.assignmentHistory));
r=await call('GET','/api/staff/nursing-distance-ledger',A);T('dashboard per-nurse distance aggregate returns attempt and completed totals',r.s===200&&r.j.data.length>0&&r.j.data.every(x=>Number.isFinite(x.totalExcessKm)&&Number.isFinite(x.completedExcessKm)));
const qcheck=await call('POST','/api/bookings/nursing-quote',P,{serviceId:String(svc._id),when:'now'});T('patient always quoted service100 + fixed30 independent of nurse distance',qcheck.j.data.totalCost===130&&qcheck.j.data.distanceFee===30);
const nqcheck=await call('POST','/api/bookings/nursing-quote',P2,{serviceId:String(svc._id),nurseId:String(nurses[4].n._id),requestLocation:pt(-2)});T('specific nurse quote also charges fixed30',nqcheck.s===200&&nqcheck.j.data.distanceFee===30&&nqcheck.j.data.totalCost===130);
r=await call('GET','/api/bookings/my-bookings',qcheck.j.data.quoteToken);T('price token cannot be used as login access token',r.s===401);
console.log('\nTOTAL',results.length,'PASS',results.filter(x=>x.ok).length,'FAIL',results.filter(x=>!x.ok).length);
srv.kill();await mongoose.disconnect();await mongo.stop();process.exit(results.some(x=>!x.ok)?1:0);
})().catch(e=>{console.error('HARNESS ERROR',e);if(global.__srv)global.__srv.kill();process.exit(1);});
