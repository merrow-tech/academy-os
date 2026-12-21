export type AlumniChoice = {
  link: string;
  school: string;
  campus: string;
  batch: number;
  name: string;
  email: string;
  status: 'not_joined' | 'opted_in' | 'withdrawn';
  revision: number;
  changedAt: string | null;
  canJoin: boolean;
  history: {action: 'opt_in' | 'withdraw'; at: string}[];
};
