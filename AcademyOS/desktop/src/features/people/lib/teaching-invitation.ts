import { validCampusConfiguration } from '@/features/school-setup/lib/campuses';
import { schoolClassName, validClassConfiguration } from '@/features/school-setup/lib/classes';
import type { Member, State } from '@/features/school-setup/lib/model';
import { isSubjectOffered } from '@/features/school-setup/lib/subject-profiles';

export const maxTeachingAssignments = 25;
export type TeachingInvitation = {
  campusId: string;
  classTeacherOf: string;
  // Only the teacher explicitly confirmed in the invitation form may be replaced.
  replaceClassTeacherId?: string;
  subjects: { classId: string; subject: string }[];
};

function readTeachingInvitation(input: unknown): TeachingInvitation | undefined {
  if (input === undefined) return;
  const value = input as Partial<TeachingInvitation> | null;
  if (!value || typeof value !== 'object' ||
    typeof value.campusId !== 'string' || typeof value.classTeacherOf !== 'string' ||
    (value.replaceClassTeacherId !== undefined && (!value.classTeacherOf ||
      typeof value.replaceClassTeacherId !== 'string' || !value.replaceClassTeacherId.trim())) ||
    !Array.isArray(value.subjects) || value.subjects.length > maxTeachingAssignments ||
    !value.subjects.every(item => item && typeof item.classId === 'string' && typeof item.subject === 'string')) {
    throw new Error('Check the teaching assignments and try again.');
  }
  return value as TeachingInvitation;
}

export function assignInvitedTeacher(state: State, member: Member, input: unknown) {
  const scope = readTeachingInvitation(input);
  if (!scope || (!scope.campusId && !scope.classTeacherOf && !scope.subjects.length)) return;
  if (member.role !== 'Teacher') throw new Error('Teaching assignments require the Teacher role.');

  const classes = state.classes ?? [];
  const byId = new Map(classes.map(schoolClass => [schoolClass.id, schoolClass]));
  const campusIds = new Set<string>();
  const subjectsByClass = new Map<string, Set<string>>();

  if (scope.campusId) {
    if (!state.campuses.some(campus => campus.id === scope.campusId)) throw new Error('Choose a campus in this school.');
    campusIds.add(scope.campusId);
  }
  if (scope.classTeacherOf) {
    const schoolClass = byId.get(scope.classTeacherOf);
    if (!schoolClass) throw new Error('Choose an available class for this class teacher.');
    if (schoolClass.classTeacherId && schoolClass.classTeacherId !== member.id && !scope.replaceClassTeacherId) {
      throw new Error(schoolClassName(schoolClass) + ' already has a class teacher. Confirm the replacement before inviting.');
    }
    if (scope.replaceClassTeacherId && scope.replaceClassTeacherId !== schoolClass.classTeacherId && schoolClass.classTeacherId !== member.id) {
      throw new Error('The class teacher has changed. Review the current teacher and confirm again.');
    }
    if (scope.campusId && schoolClass.campusId && schoolClass.campusId !== scope.campusId) {
      throw new Error('Choose a class at the selected campus.');
    }
    if (schoolClass.campusId) campusIds.add(schoolClass.campusId);
  }
  for (const { classId, subject } of scope.subjects) {
    const schoolClass = byId.get(classId);
    if (!schoolClass || !state.academic.subjects.includes(subject)) throw new Error('Choose a class and subject from this school for each assignment.');
    if (!isSubjectOffered(state.academic,subject,schoolClass.grade))
      throw new Error('Choose a subject offered for '+schoolClassName(schoolClass)+'.');
    const assigned = subjectsByClass.get(classId) ?? new Set<string>();
    if (assigned.has(subject)) throw new Error('Each class and subject pair can only be added once.');
    assigned.add(subject);
    subjectsByClass.set(classId, assigned);
    if (schoolClass.campusId) campusIds.add(schoolClass.campusId);
  }

  const next = {
    ...state,
    members: [...state.members.filter(person => person.id !== member.id), member],
    campuses: state.campuses.map(campus => campusIds.has(campus.id)
      ? { ...campus, staffIds: [...new Set([...(campus.staffIds ?? []), member.id])] }
      : campus),
    classes: classes.map(schoolClass => {
      const subjectTeachers = schoolClass.subjectTeachers ?? [];
      const additions = [...(subjectsByClass.get(schoolClass.id) ?? [])]
        .filter(subject => !subjectTeachers.some(teacher => teacher.memberId === member.id && teacher.subject === subject))
        .map(subject => ({ memberId: member.id, subject }));
      const isClassTeacher = schoolClass.id === scope.classTeacherOf;
      if (!isClassTeacher && !additions.length) return schoolClass;
      return {
        ...schoolClass,
        classTeacherId: isClassTeacher ? member.id : schoolClass.classTeacherId,
        ...(additions.length ? { subjectTeachers: [...subjectTeachers, ...additions] } : {}),
      };
    }),
  };
  if (!validCampusConfiguration(next) || !validClassConfiguration(next)) {
    throw new Error('The assignments could not be saved. Review your campus and class setup first.');
  }
  return { campuses: next.campuses, classes: next.classes };
}
