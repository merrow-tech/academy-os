const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

require.extensions['.ts'] = (module, filename) => {
  const source = fs.readFileSync(filename, 'utf8');
  const load = module.require.bind(module);
  module.require = id => load(id.startsWith('@/') ? path.join(__dirname, '../src', id.slice(2)) : id);
  module._compile(ts.transpileModule(source, {
    compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020},
  }).outputText, filename);
};

const {initialState} = require('../src/features/school-setup/lib/model.ts');
const {periodTeacherSubjects,schoolWeek,validateAttendance,validatePeriod} = require('../src/features/academics/lib/academic-timetable.ts');

const state = structuredClone(initialState);
state.members.push({id:'teacher',name:'Riya Sharma',email:'teacher@example.com',role:'Teacher',status:'Active'});
state.classes = [{id:'one',grade:'Grade 3',section:'A',classTeacherId:'teacher',subjectTeachers:[
  {memberId:'teacher',subject:'English'},
],studentIds:['s2']}];
const period = {classId:'one',teacherId:'teacher',subject:'English',date:'2026-11-25',startsAt:'09:00',endsAt:'09:40',room:' R2 '};
assert.deepEqual(validatePeriod(state,period),{...period,room:'R2'});
assert.deepEqual(periodTeacherSubjects(state,'one','teacher'),['English']);
assert.throws(()=>validatePeriod(state,{...period,subject:'Science'}),/assigned to this class and subject/);
assert.throws(()=>validatePeriod(state,{...period,classId:'other-school'}),/assigned to this class and subject/);
assert.throws(()=>validatePeriod(state,{...period,endsAt:'08:45'}),/end after it starts/);
assert.throws(()=>validatePeriod(state,{...period,date:'2026-11-28'}),/working day/);
assert.throws(()=>validatePeriod(state,{...period,date:'2026-12-24'}),/working day/);
assert.throws(()=>validatePeriod(state,{...period,date:'2027-04-01'}),/academic year/);
assert.deepEqual(schoolWeek('2026-11-29'),{from:'2026-11-23',through:'2026-11-29'});
assert.deepEqual(schoolWeek('2026-11-30'),{from:'2026-11-30',through:'2026-12-06'});

const roster = [{id:'s1'},{id:'s2'}];
const marks = [{studentId:'s1',status:'Present'},{studentId:'s2',status:'Late'}];
assert.deepEqual(validateAttendance(marks,roster,'finalized'),marks);
assert.throws(()=>validateAttendance([marks[0],marks[0]],roster,'draft'),/Check each student/);
assert.throws(()=>validateAttendance([marks[0],{studentId:'another-class',status:'Absent'}],roster,'draft'),/Check each student/);
assert.throws(()=>validateAttendance([marks[0]],roster,'draft'),/current class roster/);
assert.throws(()=>validateAttendance([marks[0],{...marks[1],status:'Unmarked'}],roster,'finalized'),/Mark every student/);
assert.equal(validateAttendance([marks[0],{...marks[1],status:'Unmarked'}],roster,'draft')[1].status,'Unmarked');
console.log('PASS: timetable assignment scope, calendar validation, and attendance roster validation.');

const {academicPeriodError} = require('../src/features/school-setup/lib/academic-periods.ts');
const {removeCampus} = require('../src/features/school-setup/lib/campuses.ts');
const {createSampleSchool, samplePeriods} = require('../src/features/staff-shell/components/role-dashboard/sample-school.ts');
const {createSampleAcademicSource} = require('../src/features/staff-shell/components/role-dashboard/sample-registers.ts');
const school = createSampleSchool();
const year = school.academic;
const [first, second] = year.terms;
const [winter] = year.assessmentPeriods;
const [open, closed] = year.campusExceptions;
const validate = patch => academicPeriodError({...year, ...patch}, school.campuses);
assert.equal(academicPeriodError(initialState.academic, initialState.campuses), null);
assert.equal(validate({terms:[second, first]}), null);
assert.match(validate({terms:[first, {...second, start:first.end}]}), /overlaps/);
assert.match(validate({terms:[first, {...second, end:'2027-02-29'}]}), /within/);
assert.match(validate({end:'2026-12-31'}), /within/);
assert.match(validate({terms:[first]}), /Choose a term/);
assert.match(validate({assessmentPeriods:[{...winter, termId:first.id}]}), /within/);
assert.match(validate({assessmentPeriods:[winter, {...winter,id:'a3',start:winter.end}]}), /overlaps/);
assert.match(validate({assessmentPeriods:[{...winter,end:'2026-12-01'}]}), /before/);
assert.equal(validate({assessmentPeriods:[{...winter,start:winter.end}]}), null);
assert.match(validate({campusExceptions:[open, {...open,id:'e3'}]}), /already has/);
assert.equal(validate({campusExceptions:[open, {...open,id:'e3',campusId:'c2'}]}), null);
assert.match(validate({week:[...year.week, 'Sat']}), /already a working day/);
assert.match(validate({campusExceptions:[{...closed,date:'2026-12-24'}]}), /already a day off/);
assert.match(validate({campusExceptions:[{...closed,campusId:'old'}]}), /current campus/);
assert.throws(()=>removeCampus(school,'c2'), /calendar exceptions/);
for (const bad of [{terms:null},{assessmentPeriods:{}},{terms:[null]},{terms:[first,first]},
  {holidays:[...year.holidays,{...year.holidays[0],id:'h2'}]},{campusExceptions:[{...open,kind:'other'}]}]) {
  assert.ok(validate(bad));
}
const schedule = (classId, date) => validatePeriod(school, {...samplePeriods[0],classId,date});
assert.equal(schedule('6a',open.date).date,open.date);
assert.throws(()=>schedule('8a',open.date), /working day/);
assert.throws(()=>schedule('8a',closed.date), /working day/);
assert.equal(schedule('6a',closed.date).date,closed.date);
year.campusExceptions.push({...open,id:'make-up',date:'2026-12-24'});
assert.equal(validate({}),null);
assert.equal(schedule('6a','2026-12-24').date,'2026-12-24');
assert.throws(()=>schedule('8a','2026-12-24'), /working day/);
const {directorHolidays} = require('../src/features/director/lib/director-today.ts');
const day = {...year,campuses:school.campuses};
assert.deepEqual(directorHolidays(day,'c1'),[]);
assert.deepEqual(directorHolidays(day,'c2').map(row=>row.date),[closed.date,'2026-12-24']);
assert.match(directorHolidays(day,'')[1].name,/open at Main campus/);
const sample = createSampleAcademicSource();
const calendar = (route,query) => sample.read('/api/'+route+'/school-calendar?'+query);
assert.equal(calendar('staff','month=2027-01').terms[0].id,second.id);
assert.equal(calendar('staff','month=2027-01').assessmentPeriods.length,0);
assert.equal(calendar('staff','month=2026-12').campusExceptions.length,2);
const child = calendar('family','month=2026-12&link=s1');
assert.deepEqual(child.campusExceptions.map(row=>row.campusId),['c1']);
assert.ok(child.events.every(event=>event.kind!=='staff_meeting'));
assert.deepEqual(calendar('family','link=s3').campusExceptions.map(row=>row.campusId),['c2']);
assert.throws(()=>calendar('family','link=unknown'));
console.log('PASS: terms, assessments, campus exceptions, timetable overrides and calendar previews.');
