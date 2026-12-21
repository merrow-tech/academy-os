import type {Academic} from './model';

export const languageOptions = {
  none:'Not a language', first:'First language', second:'Second language',
  third:'Third language', additional:'Additional language',
} as const;

export type SubjectOffering = {
  grade:string;
  rule:'compulsory'|'elective';
  language:keyof typeof languageOptions;
  theory:number;
  practical:number;
};
export type SubjectProfile = {name:string;code:string;offerings:SubjectOffering[]};
type Catalogue = Pick<Academic,'subjects'|'subjectProfiles'>;

// Subject names remain the links used by existing records. An unconfigured
// subject keeps the school's original all-grade availability.
export function isSubjectOffered(academic:Catalogue,subject:string,grade:string,electiveOnly=false) {
  if (!academic.subjects.includes(subject)) return false;
  const profile=academic.subjectProfiles?.find(item=>item.name===subject);
  return !profile || profile.offerings.some(row=>row.grade===grade && (!electiveOnly || row.rule==='elective'));
}

export function subjectsForGrade(academic:Catalogue,grade:string) {
  return academic.subjects.filter(name=>isSubjectOffered(academic,name,grade));
}

export function electiveSubjects(academic:Catalogue) {
  return academic.subjects.filter(name=>{
    const profile=academic.subjectProfiles?.find(item=>item.name===name);
    return !profile || profile.offerings.some(row=>row.rule==='elective');
  });
}

const validName=(name:unknown,max:number):name is string=>typeof name==='string' && name.length>0 &&
  name.length<=max && name.trim()===name && !/[\x00-\x1f\x7f]/.test(name);
const percentage=(n:unknown):n is number=>typeof n==='number' && Number.isInteger(n) && n>=0 && n<=100;

export function subjectProfileError({subjectProfiles,subjects,grades}:Pick<Academic,'subjects'|'grades'|'subjectProfiles'>,editingName?:string):string|null {
  if (subjectProfiles===undefined) return null;
  if (!Array.isArray(subjectProfiles)||subjectProfiles.length>subjects.length)
    return 'Keep one set of settings for each subject.';
  const codes=new Map<string,string>(),names=new Set<string>();
  for (const profile of subjectProfiles) {
    if (!profile || !validName(profile.name,100) || !subjects.includes(profile.name) ||
        names.has(profile.name) || Object.keys(profile).length!==3)
      return 'Choose each subject once from the school subject list.';
    const {name,code,offerings}=profile;
    names.add(name);
    if (!validName(code,20) || !/^[A-Z0-9][A-Z0-9._-]*$/.test(code))
      return 'Start the code with a letter or number. Use up to 20 letters, numbers, dots, hyphens or underscores.';
    if (codes.has(code)) return code+' is already used for '+codes.get(code)+'. Choose a different code for '+name+'.';
    codes.set(code,name);
    // Removing a grade can affect several profiles. Let the editor repair them
    // individually while keeping code uniqueness and checking all grades on save.
    if (editingName!==undefined && editingName!==name) continue;
    if (!Array.isArray(offerings)||!offerings.length||offerings.length>grades.length)
      return 'Choose at least one current grade for '+name+' and review any removed grades.';
    const selected=new Set<string>();
    for (const row of offerings) {
      if (!row || !validName(row.grade,40) || !grades.includes(row.grade) || selected.has(row.grade) || Object.keys(row).length!==5)
        return 'Review the grades for '+name+'. Choose each current grade only once.';
      selected.add(row.grade);
      if (row.rule!=='compulsory' && row.rule!=='elective') return 'Choose compulsory or elective for '+name+' in '+row.grade+'.';
      if (typeof row.language!=='string' || !Object.hasOwn(languageOptions,row.language))
        return 'Choose a language option for '+name+' in '+row.grade+'.';
      if (!percentage(row.theory) || !percentage(row.practical) || row.theory+row.practical!==100)
        return 'Use whole percentages for '+name+' in '+row.grade+'. Theory and practical must add up to 100%.';
    }
  }
  return null;
}
