import type {ReactNode} from 'react';
import {
  BookOpen, Building2, BusFront, CalendarDays, ClipboardCheck, ContactRound,
  FlaskConical, GraduationCap, HeartHandshake, Hospital, LayoutDashboard,
  Megaphone, Monitor, Music, Presentation, School, ShieldCheck, Trophy,
  UserRoundPlus, UsersRound, WalletCards, Wrench, type LucideIcon,
} from 'lucide-react';

const symbols: Record<string, LucideIcon> = {
  'School Admin': School, Principal: ShieldCheck, Board: Building2,
  Teacher: Presentation, student: GraduationCap, guardian: UsersRound,
  'Front office': ContactRound, Admissions: UserRoundPlus, Transport: BusFront,
  'Science Labs': FlaskConical, 'Performing Arts': Music, 'Facilities & Stores': Wrench,
  'Sports & Physical Education': Trophy, 'Medical Room': Hospital, Counselling: HeartHandshake,
  Academics: CalendarDays, Operations: Building2, Communications: Megaphone,
  Examinations: ClipboardCheck, HR: UsersRound, Library: BookOpen, Finance: WalletCards, IT: Monitor,
};

/** A role or navigation symbol beside the title, with room for a wrapping subtitle. */
export function DashboardHeading({role, icon, children}: {role?: string; icon?: ReactNode; children: ReactNode}) {
  const Symbol = role && Object.hasOwn(symbols,role) ? symbols[role] : LayoutDashboard;
  return <div className="dashboard-heading">
    <span className="dashboard-symbol" aria-hidden="true">{icon ?? <Symbol size={24} strokeWidth={1.75}/>}</span>
    <div>{children}</div>
  </div>;
}
