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
const Gov=require(path+'src/models/governorateModel');
const admin=await mkUser('Admin',1,0);const A=tokOf(admin);
const svc=await Svc.create({name:'حقنة',basePrice:100,isActive:true});
const mkNurse=async(i,km,rt,gov)=>{const u=await mkUser('Nurse',i,km);const n=await Nurse.create({name:'nurse'+i,userId:u._id,phoneNumber:'0111000'+i,location:pt(km),rating:rt,workingHours:{start:'00:00',end:'23:59'},isAvailable:true,commissionRate:10,governorateId:gov||null});return {u,n,t:tokOf(u)};};
// seeded default governorate
let gl=(await call('GET','/api/governorates')).j.data;
T('public list has seeded Fayoum, active',gl.length===1&&gl[0].name==='الفيوم'&&gl[0].isActive===true);
const fay=await Gov.findOne({code:'fayoum'}).lean();
const patient=await mkUser('Patient',2,0);const P=tokOf(patient);
let r=await call('POST','/api/staff/governorates',P,{name:'الجيزة'});T('patient cannot create governorate',r.s===403,'s='+r.s);
r=await call('POST','/api/staff/governorates',A,{name:'الجيزة'});T('admin creates a governorate',r.s===201&&r.j.data.isActive===true,'s='+r.s);
const giza=r.j.data;
r=await call('POST','/api/staff/governorates',A,{name:'الجيزة'});T('duplicate governorate name rejected',r.s===400);
const nA=await mkNurse(10,1.0,4.0,fay._id);       // Fayoum, nearer but lower rated
const nB=await mkNurse(11,0.9,5.0,giza._id);      // Giza, same spot, higher rated
const nA2=await mkNurse(12,3.0,3.0,fay._id);
const nLegacy=await mkNurse(13,0.5,5.0,null);     // no governorate
// legacy patient (no governorate): old behavior, no scoping
const legacy=await mkUser('Patient',3,0);const PL=tokOf(legacy);
r=await call('POST','/api/bookings/nursing-request',PL,{serviceId:String(svc._id),when:'now'});
let lb=await NB.findOne({patientId:legacy._id}).lean();
T('legacy patient (no governorate) still works, nearest nurse regardless of governorate',r.s===201&&String(lb.nurseId)===String(nLegacy.n._id)&&!lb.governorateId,'s='+r.s);
await NB.deleteMany({});
// patient picks governorate
r=await call('PUT','/api/governorates/me',P,{governorateId:String(fay._id)});T('patient selects governorate',r.s===200&&r.j.data.governorate.name==='الفيوم');
r=await call('GET','/api/governorates/me',P);T('selection is saved on the account',r.j.data.governorate&&r.j.data.governorate.id===String(fay._id));
// address without governorate (legacy): it gets tagged with the patient's chosen governorate, not blocked
r=await call('POST','/api/bookings/nursing-request',P,{serviceId:String(svc._id),when:'now'});
let addrAfter=await User.findById(patient._id).lean();
T('legacy address without governorate is tagged with the chosen governorate (booking not blocked)',r.s===201&&String(addrAfter.addresses[0].governorateId)===String(fay._id),'s='+r.s+' '+(r.j.message||''));
await NB.deleteMany({});
const addrId=String((await User.findById(patient._id).lean()).addresses[0]._id);
// address in another governorate: blocked, no auto change
r=await call('PATCH','/api/users/addresses/'+addrId+'/governorate',P,{governorateId:String(giza._id)});T('address governorate can be set',r.s===200);
r=await call('POST','/api/bookings/nursing-request',P,{serviceId:String(svc._id),when:'now'});
T('address in another governorate: blocked, message names both',r.s===400&&/الجيزة/.test(r.j.message)&&/الفيوم/.test(r.j.message),r.j.message);
T('mismatch creates no booking and keeps the chosen governorate',(await NB.countDocuments({}))===0&&String((await User.findById(patient._id).lean()).governorateId)===String(fay._id));
// matching address
r=await call('PATCH','/api/users/addresses/'+addrId+'/governorate',P,{governorateId:String(fay._id)});
r=await call('POST','/api/bookings/nursing-request',P,{serviceId:String(svc._id),when:'now'});
let db=await NB.findOne({patientId:patient._id}).lean();
T('matching address: booking created and stored with its governorate',r.s===201&&String(db.governorateId)===String(fay._id));
T('auto-assign stays inside the governorate (not the closer/higher-rated Giza or no-governorate nurse)',String(db.nurseId)===String(nA.n._id),String(db.nurseId));
// decline -> next nurse in same governorate, never another governorate
r=await call('POST','/api/provider-dashboard/bookings/'+db._id+'/decline',nA.t,{reason:'test'});
db=await NB.findById(db._id).lean();
T('reassignment after decline goes to the other Fayoum nurse',r.s===200&&String(db.nurseId)===String(nA2.n._id),String(db.nurseId));
r=await call('POST','/api/provider-dashboard/bookings/'+db._id+'/decline',nA2.t,{reason:'test'});
db=await NB.findById(db._id).lean();
T('no Fayoum nurse left: never reassigned to Giza, waits for admin',!db.nurseId||String(db.nurseId)!==String(nB.n._id)&&String(db.nurseId)!==String(nLegacy.n._id));
T('booking governorate unchanged by reassignment',String(db.governorateId)===String(fay._id));
// manual admin assignment constraint
r=await call('PATCH','/api/staff/bookings/'+db._id+'/assign-nurse',A,{nurseId:String(nB.n._id)});
T('admin cannot assign a nurse from another governorate',r.s===400&&/محافظة/.test(r.j.message||''),'s='+r.s+' '+(r.j.message||''));
r=await call('PATCH','/api/staff/bookings/'+db._id+'/assign-nurse',A,{nurseId:String(nA2.n._id)});
T('admin can assign a nurse from the booking governorate',r.s===200,'s='+r.s+' '+(r.j.message||''));
// specific nurse
const q={serviceId:String(svc._id),requestLocation:pt(0)};
await NB.updateMany({},{status:'cancelled',acceptanceStatus:null});
r=await call('POST','/api/bookings/nursing',P,{...q,nurseId:String(nB.n._id)});
T('specific nurse from another governorate rejected',r.s===400&&/محافظتك/.test(r.j.message||''),'s='+r.s+' '+(r.j.message||''));
r=await call('POST','/api/bookings/nursing',P,{...q,nurseId:String(nA.n._id)});
T('specific nurse from own governorate accepted and stored with governorate',r.s===201&&String((await NB.findOne({patientId:patient._id,requestedByPatient:true}).lean()).governorateId)===String(fay._id),'s='+r.s+' '+(r.j.message||''));
await NB.updateMany({},{status:'cancelled',acceptanceStatus:null});
// nurse search filters
r=await call('GET','/api/nurses/filter?governorateId='+fay._id);
T('nurse filter by governorate returns only that governorate',r.s===200&&r.j.data.length===2&&r.j.data.every(n=>String(n.governorateId)===String(fay._id)),String(r.j.data&&r.j.data.length));
r=await call('GET','/api/nurses/filter?governorateId=bad');T('invalid governorate filter returns nothing',r.s===200&&r.j.data.length===0);
// closing a governorate stops new requests only
await NB.deleteMany({});
r=await call('POST','/api/provider-dashboard/bookings/x/decline',nA.t,{});
r=await call('POST','/api/bookings/nursing-request',P,{serviceId:String(svc._id),when:'now'});const openB=await NB.findOne({patientId:patient._id}).lean();
T('open governorate booking exists before closing',r.s===201&&!!openB);
r=await call('PATCH','/api/staff/governorates/'+fay._id,A,{isActive:false});T('admin closes governorate',r.s===200&&r.j.data.isActive===false);
r=await call('POST','/api/bookings/nursing-request',P,{serviceId:String(svc._id),when:'day',date:new Date(Date.now()+86400000).toISOString().slice(0,10)});
T('closed governorate rejects new requests with a clear message',r.s===400&&/الفيوم/.test(r.j.message||''),'s='+r.s+' '+(r.j.message||''));
r=await call('PUT','/api/governorates/me',P,{governorateId:String(fay._id)});T('cannot select a closed governorate',r.s===400);
T('closed governorate hidden from public list',(await call('GET','/api/governorates')).j.data.every(g=>g.id!==String(fay._id)));
T('existing booking is not touched by closing',(await NB.findById(openB._id).lean()).status===openB.status);
r=await call('PATCH','/api/staff/governorates/'+fay._id,A,{isActive:true});T('admin reopens governorate',r.s===200&&r.j.data.isActive===true);
// patient changes governorate later: old booking keeps its own
r=await call('PUT','/api/governorates/me',P,{governorateId:String(giza._id)});
T('changing selection does not change an existing booking governorate',r.s===200&&String((await NB.findById(openB._id).lean()).governorateId)===String(fay._id));
// staff views and explicit assignment
r=await call('GET','/api/staff/governorates',A);
const fRow=r.j.data.find(g=>g.name==='الفيوم');
T('staff list shows counts and unassigned totals',r.s===200&&fRow.nursesCount===2&&r.j.unassigned.nurses===1,JSON.stringify(r.j.unassigned));
r=await call('GET','/api/staff/governorates/review',A);
T('review lists nurses with no governorate (nothing auto-assigned)',r.s===200&&r.j.data.nurses.length===1&&String(r.j.data.nurses[0]._id)===String(nLegacy.n._id));
r=await call('POST','/api/staff/governorates/assign',A,{governorateId:String(fay._id),nurseIds:[String(nLegacy.n._id)]});
T('admin explicitly assigns a governorate',r.s===200&&r.j.data.nurses===1&&String((await Nurse.findById(nLegacy.n._id).lean()).governorateId)===String(fay._id));
r=await call('GET','/api/staff/nurses?governorateId='+giza._id,A);T('staff nurse list filters by governorate',r.s===200&&r.j.data.length===1&&r.j.data[0].name==='nurse11');
r=await call('GET','/api/staff/bookings?governorateId='+fay._id,A);T('staff bookings filter by governorate',r.s===200);
r=await call('PATCH','/api/staff/nurses/'+nA.n._id,A,{governorateId:'000000000000000000000000'});T('staff nurse update rejects unknown governorate',r.s===404,'s='+r.s);
r=await call('PATCH','/api/staff/nurses/'+nA.n._id,A,{governorateId:String(giza._id)});T('staff can change a nurse governorate',r.s===200&&String(r.j.data.governorateId)===String(giza._id));
r=await call('PATCH','/api/nurses/'+nA.n._id,nA.t,{governorateId:String(fay._id)});T('a nurse cannot change own governorate (field ignored)',String((await Nurse.findById(nA.n._id).lean()).governorateId)===String(giza._id),'s='+r.s);

// ===== direct-API bypass attempts (the legacy path is NOT treated as isolation) =====
await NB.deleteMany({});
const bp=await mkUser('Patient',4,0);const BP=tokOf(bp);
await call('PUT','/api/governorates/me',BP,{governorateId:String(fay._id)});
const bAddr=String((await User.findById(bp._id).lean()).addresses[0]._id);
await call('PATCH','/api/users/addresses/'+bAddr+'/governorate',BP,{governorateId:String(fay._id)});
await Nurse.updateOne({_id:nA.n._id},{governorateId:giza._id});
const sendNow=(tok,extra={})=>call('POST','/api/bookings/nursing-request',tok,{serviceId:String(svc._id),when:'now',...extra});
// 1. body override of governorate / nurse
r=await sendNow(BP,{governorateId:String(giza._id),nurseId:String(nB.n._id)});
let bb=await NB.findOne({patientId:bp._id}).lean();
T('body governorateId/nurseId cannot override the account scope',!bb||(String(bb.governorateId)===String(fay._id)&&String(bb.nurseId||'')!==String(nB.n._id)),'s='+r.s);
await NB.deleteMany({});
// 2. profile update cannot clear or switch governorate (mass assignment)
r=await call('PATCH','/api/auth/profile',BP,{governorateId:String(giza._id)});
T('profile PATCH cannot switch governorate',String((await User.findById(bp._id).lean()).governorateId)===String(fay._id),'s='+r.s);
r=await call('PATCH','/api/auth/profile',BP,{governorateId:null});
T('profile PATCH cannot clear governorate',String((await User.findById(bp._id).lean()).governorateId)===String(fay._id),'s='+r.s);
// 3. cannot select a non-existent / malformed governorate
r=await call('PUT','/api/governorates/me',BP,{governorateId:'zzz'});T('invalid governorate id rejected',r.s===400||r.s===404,'s='+r.s);
r=await call('PUT','/api/governorates/me',BP,{governorateId:'000000000000000000000000'});T('unknown governorate id rejected',r.s===404);
// 4. cannot set another user address governorate
const other=await mkUser('Patient',5,0);const OP=tokOf(other);
r=await call('PATCH','/api/users/addresses/'+bAddr+'/governorate',OP,{governorateId:String(giza._id)});
T("cannot edit someone else's address governorate",r.s>=400&&String((await User.findById(bp._id).lean()).addresses[0].governorateId)===String(fay._id),'s='+r.s);
// 5. patient/nurse cannot use staff governorate endpoints
for(const [m,u,b] of [['GET','/api/staff/governorates'],['POST','/api/staff/governorates/assign',{governorateId:String(fay._id),patientIds:[String(bp._id)]}],['PATCH','/api/staff/governorates/'+fay._id,{isActive:false}],['GET','/api/staff/governorates/review']]){
  const a=await call(m,u,BP,b),n=await call(m,u,nA.t,b);
  T('non-staff blocked on '+m+' '+u,a.s===403&&n.s===403,a.s+'/'+n.s);
}
// 6. nurse in other governorate cannot be picked even when the nurse is the only one in range
await Nurse.updateMany({governorateId:fay._id},{isAvailable:false});
r=await sendNow(BP);bb=await NB.findOne({patientId:bp._id}).lean();
T('no Fayoum nurse available: request does not leak to another governorate',!bb||!bb.nurseId||String(bb.governorateId)===String(fay._id)&&![nB.n._id,nA.n._id].map(String).includes(String(bb.nurseId)),'s='+r.s);
await Nurse.updateMany({},{isAvailable:true});await NB.deleteMany({});
// 7. unclassified patient: documented preparation-mode behaviour, and enforced mode blocks it
r=await sendNow(PL);T('PREP MODE: unclassified patient still served (legacy, not isolation)',r.s===201,'s='+r.s);await NB.deleteMany({});
const env2={...env,PORT:'4101',GOVERNORATES_ENFORCED:'true'};
const srv2=spawn('node',['src/app.js'],{cwd:path,env:env2});await new Promise(r=>setTimeout(r,5000));
const call2=async(m,u,tok,body)=>{const x=await fetch('http://localhost:4101'+u,{method:m,headers:{'content-type':'application/json',authorization:'Bearer '+tok},body:body?JSON.stringify(body):undefined});let j={};try{j=await x.json()}catch(e){}return{s:x.status,j}};
r=await call2('POST','/api/bookings/nursing-request',PL,{serviceId:String(svc._id),when:'now'});
T('ENFORCED MODE: unclassified patient blocked with a clear message',r.s===400&&/محافظتك/.test(r.j.message||''),'s='+r.s+' '+(r.j.message||''));
T('ENFORCED MODE: no booking created',(await NB.countDocuments({patientId:legacy._id}))===0);
r=await call2('POST','/api/bookings/nursing',PL,{serviceId:String(svc._id),requestLocation:pt(0),nurseId:String(nB.n._id)});
T('ENFORCED MODE: specific-nurse booking by unclassified patient blocked',r.s===400,'s='+r.s);
srv2.kill();

// ===== deleted account cannot continue with an old access token =====
const gone=await mkUser('Patient',6,0);const GT=tokOf(gone);
r=await call('GET','/api/governorates/me',GT);T('live account token works',r.s===200);
await User.deleteOne({_id:gone._id});
r=await call('GET','/api/governorates/me',GT);T('deleted account: old access token rejected (401)',r.s===401,'s='+r.s);
r=await call('PUT','/api/governorates/me',GT,{governorateId:String(fay._id)});T('deleted account: cannot write with old token',r.s===401,'s='+r.s);
// pricing untouched
T('pricing endpoint unchanged (30 fixed visit fee)',(await call('GET','/api/app-config/pricing')).j.data.patientVisitFee===30);
console.log('\nTOTAL',results.length,'PASS',results.filter(x=>x.ok).length,'FAIL',results.filter(x=>!x.ok).length);
srv.kill();await mongoose.disconnect();await mongo.stop();process.exit(results.some(x=>!x.ok)?1:0);
})().catch(e=>{console.error('HARNESS ERROR',e);if(global.__srv)global.__srv.kill();process.exit(1);});
