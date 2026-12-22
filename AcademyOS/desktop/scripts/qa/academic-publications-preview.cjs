// Exercise isolated School Admin and Academics walkthroughs through the preview request adapter.
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const ts=require('typescript');
globalThis.fetch=()=>assert.fail('Sample calendar requests must stay local.');
require.extensions['.ts']=(mod,file)=>{
  const load=mod.require.bind(mod);
  mod.require=name=>load(name.startsWith('@/')?join(__dirname,'../../src',name.slice(2)):name);
  mod._compile(ts.transpileModule(readFileSync(file,'utf8'),{
    compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
  }).outputText,file);
};
const {publicationEndpoint,cloneCalendar}=require('../../src/features/school-setup/lib/academic-publications.ts');
const {compareCalendars}=require('../../src/features/school-setup/lib/calendar-comparison.ts');
const {allocationEndpoint}=require('../../src/features/school-setup/lib/teacher-allocations.ts');
const {sampleWorkspace:workspaceId,createSampleSchool}=require('../../src/features/staff-shell/components/role-dashboard/sample-school.ts');
const {createSampleAcademicSource}=require('../../src/features/staff-shell/components/role-dashboard/sample-registers.ts');

function preview() {
  const sample=createSampleAcademicSource();
  const read=(access='owner',params={})=>sample.read(publicationEndpoint+'?'+new URLSearchParams({workspaceId,access,...params}));
  const post=(access,action,fields={},overrides={})=>{
    const {revision,draft}=read(access);
    const values={version:draft?.version??0,...fields};
    return sample.request(publicationEndpoint,{method:'POST',body:JSON.stringify({workspaceId,access,revision,action,values,...overrides})});
  };
  const month=(date,link)=>sample.read('/api/'+(link?'family':'staff')+'/school-calendar?month='+date+(link?'&link='+link:''));
  return {sample,read,post,month};
}

async function coordinator() {
  const {read,post,month}=preview();
  const submitted=read('coordinator');
  assert.equal(submitted.draft.status,'submitted');
  assert.ok(submitted.gaps.length);
  assert.ok(!submitted.events.some(row=>row.action==='saved'));
  const live=month('2026-12');
  assert.ok(!live.holidays.some(row=>row.name==='Winter closure'));
  await assert.rejects(post('coordinator','return',{comment:'   '}));
  await assert.rejects(post('coordinator','publish'));
  await assert.rejects(post('owner','approve'));
  const approved=await post('coordinator','approve',{comment:'Dates checked.'});
  assert.equal(approved.draft.status,'approved');
  assert.notEqual(approved.events[0].actor,submitted.events[0].actor);
  assert.deepEqual(month('2026-12'),live);
  const published=await post('owner','publish');
  assert.equal(published.draft,null);
  assert.equal(published.events[0].comment,'Dates checked.');
  assert.ok(month('2026-12','s1').holidays.some(row=>row.name==='Winter closure'));
  assert.ok(!month('2026-12','s1').campusExceptions.some(row=>row.name==='Building repairs'));
  assert.ok(month('2026-12','s3').campusExceptions.some(row=>row.name==='Building repairs'));
  assert.deepEqual(preview().read('coordinator'),submitted);
  console.log('PASS separate coordinator review, unpublished closure isolation, campus visibility and reset');
}

async function cloneAndReview() {
  const {sample,read,post,month}=preview();
  const {current,campuses}=read();
  assert.deepEqual(compareCalendars(current,structuredClone(current),campuses),[]);
  const changed=structuredClone(current);
  changed.holidays=[];
  changed.terms[0].name='First semester';
  changed.week.push('Sat');
  changed.campusExceptions.push({id:'training',campusId:'c2',kind:'holiday',name:'Training',date:'2026-12-11'});
  const rows=compareCalendars(current,changed,campuses);
  assert.ok(rows.some(r=>r.before?.name==='Term 1'&&r.after?.name==='First semester'));
  assert.ok(rows.some(r=>r.before?.key==='week'&&r.after.value.includes('Sat')));
  assert.ok(rows.some(r=>r.before?.kind==='School holiday'&&!r.after));
  assert.ok(rows.some(r=>!r.before&&r.after.name==='Training'&&r.after.value.includes('North campus')));
  const source={...current,holidays:[...current.holidays,{...current.holidays[0],id:'repeat',date:'2026-12-25'}]};
  const shifted=cloneCalendar(source,'2027–28','2027-06-01','2028-03-31');
  const compared=compareCalendars(source,shifted,campuses);
  assert.ok(compared.every(row=>row.before&&row.after));
  assert.equal(new Set(compared.map(r=>r.before.key)).size,compared.length);
  assert.equal(compared.filter(r=>r.before.kind==='School holiday').length,2);
  assert.equal(read().draft,null);
  assert.throws(()=>read('principal'));
  assert.throws(()=>read('owner',{workspaceId:'other'}));
  assert.throws(()=>read('owner',{before:'x'}));
  const calendar=cloneCalendar(current,'2027–28','2027-06-01','2028-03-31');
  await assert.rejects(post('owner','save',{calendar},{workspaceId:'other'}));
  await assert.rejects(post('owner','save',{calendar},{revision:0}));
  await assert.rejects(post('coordinator','save',{calendar}));
  const saved=await post('owner','save',{calendar});
  assert.deepEqual(saved.draft.base,current);
  assert.ok(saved.gaps.length);
  assert.equal(read('coordinator').draft,null);
  assert.ok(!read('coordinator').events.some(row=>row.action==='saved'));
  saved.draft.calendar.name='Mutated copy';
  const submitted=await post('owner','submit');
  assert.equal(submitted.draft.calendar.name,calendar.name);
  await assert.rejects(post('owner','save',{calendar}));
  await assert.rejects(post('owner','publish'));
  await assert.rejects(post('coordinator','approve',{version:saved.draft.version}));
  const comment='Please confirm the winter dates.';
  await post('coordinator','return',{comment});
  assert.equal(read().draft.comment,comment);
  await assert.rejects(post('owner','submit'));
  calendar.holidays[0].name='Winter closure confirmed';
  await post('owner','save',{calendar});
  await post('owner','submit');
  await post('coordinator','approve');
  assert.equal(read().future,null);
  const result=await post('owner','publish');
  assert.deepEqual(result.current,current);
  assert.deepEqual(result.future,calendar);
  assert.deepEqual(result.gaps,saved.gaps);
  assert.equal(result.canActivate,false);
  await assert.rejects(post('owner','activate'),/rollover/);
  assert.equal(month('2026-12').academic.name,current.name);
  assert.equal(month('2027-12').academic.name,calendar.name);
  assert.equal(month('2027-12','s1').holidays[0].name,'Winter closure confirmed');
  assert.deepEqual(sample.publishedCalendar(),current);
  assert.equal(result.events.find(event=>event.action==='returned').calendar.holidays[0].name,current.holidays[0].name);
  const edited=await post('owner','save',{calendar:{...calendar,name:'2027–28 revised'}});
  assert.deepEqual(edited.draft.base,calendar);
  await post('owner','discard');
  assert.deepEqual(read().future,calendar);
  console.log('PASS draft comparison, conflict rejection, return, resubmission, future publication and history');
}

async function enforceClosures() {
  const {sample,read,post,month}=preview();
  const {current}=read();
  const date='2026-12-23';
  const calendar={...current,
    holidays:[...current.holidays,{id:'winter',name:'Winter closure',date}],
    campusExceptions:[...current.campusExceptions,{id:'opening',name:'North open day',kind:'working_day',campusId:'c2',date}],
  };
  await post('owner','save',{calendar});
  await post('owner','submit');
  await post('coordinator','approve');
  const timetable=(operation,periodId,classId)=>sample.request('/api/workspace/timetable',{
    method:'POST',body:JSON.stringify({operation,periodId,details:{date,classId,teacherId:'teacher',subject:'Mathematics'}}),
  });
  await timetable('save','main','6a');
  await timetable('save','north','8a');
  await assert.rejects(post('owner','publish'),/scheduled classes/);
  assert.deepEqual(read().current,current);
  assert.equal(read().draft.status,'approved');
  await timetable('delete','main');
  await post('owner','publish');
  assert.ok(month('2026-12','s1').holidays.some(row=>row.date===date));
  assert.ok(!month('2026-12','s3').holidays.some(row=>row.date===date));
  assert.ok(month('2026-12','s3').campusExceptions.some(row=>row.name==='North open day'));
  console.log('PASS timetable conflict at publication time, retried publication and local school holiday override');
}

async function syncAndHistory() {
  const {sample,read,post}=preview();
  const {current}=read();
  const calendar={...current,holidays:[...current.holidays,{id:'winter',name:'Winter closure',date:'2026-12-23'}]};
  await post('owner','save',{calendar});
  const allocations=sample.read(allocationEndpoint+'?workspaceId='+workspaceId);
  const prior=read().gaps;
  await sample.request(allocationEndpoint,{method:'POST',body:JSON.stringify({
    workspaceId,revision:allocations.revision,action:'save',
    values:{classId:'6a',teacherId:'ira',subject:'Science',periods:2,startsOn:allocations.today,endsOn:current.end,replaceId:null},
  })});
  assert.ok(read().gaps.length<prior.length);
  await post('owner','submit');
  const school=createSampleSchool();
  school.classes=sample.allocationClasses();
  school.academic.terms[0].lockedAt='2026-12-07T06:00:00Z';
  sample.syncTeacherAllocations(school);
  assert.equal(read().draft.stale,true);
  await assert.rejects(post('coordinator','approve'));
  await post('owner','discard');
  const revised={...read().current,holidays:calendar.holidays};
  for(let i=0;i<11;i++){
    await post('owner','save',{calendar:revised});
    await post('owner','discard');
  }
  const page=read();
  assert.equal(page.events.length,20);
  assert.equal(page.hasMore,true);
  const older=read('owner',{before:page.events.at(-1).id});
  assert.ok(older.events.length&&older.events.every(event=>event.id<page.events.at(-1).id));
  assert.ok(read('coordinator').events.every(event=>!['saved','discarded'].includes(event.action)));
  console.log('PASS live allocation warnings, stale approval guard, immutable paged history and private drafts');
}

coordinator().then(cloneAndReview).then(enforceClosures).then(syncAndHistory).catch(error=>{console.error(error);process.exitCode=1;});
