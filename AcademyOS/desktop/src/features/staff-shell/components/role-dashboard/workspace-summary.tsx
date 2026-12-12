import type {ReactNode} from 'react';
import { WorkspaceHeader } from '@/shared/ui/application-shell';
import { SummaryStrip, type Metric } from '@/shared/ui/workspace-data';

type Props = {
  context: string;
  role?: string;
  title: string;
  description: string;
  action?: ReactNode;
  stats: Metric[];
};

export function WorkspaceSummary({context,title,description,action,stats,role='Staff'}: Props) {
  return <section className="app-summary" aria-label={context}>
    <WorkspaceHeader role={role} title={title} description={description} actions={action}/>
    <SummaryStrip entries={stats}/>
  </section>;
}
