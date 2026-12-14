import type {ReactNode} from 'react';
import {AppEmpty,AppSection} from '@/shared/ui/workspace-data';
import {RecordDate,RecordFacts} from '@/shared/ui/record-facts';
import {SchoolTimestamp} from '@/shared/ui/school-timestamp';

type WorkItem={
  id:string; title:string; description?:string; status:string; dueDate?:string;
  createdAt?:string; lastSubmittedAt?:string; completedAt?:string;
  control?:ReactNode;
};

export function AssignedWork({tasks,today,id='assigned-work'}:{tasks:WorkItem[];today:string;id?:string}) {
  const open=tasks.filter(task=>task.status!=='Completed');
  const overdue=open.filter(task=>task.dueDate&&task.dueDate<today).length;
  return <AppSection id={id} className="staff-tasks" title="Your assigned work"
    description={tasks.length?open.length?open.length+' of '+tasks.length+' still open. '+(overdue?overdue+' past the due date.':'No overdue tasks.'):'All assigned work is complete.':undefined}>
    {tasks.length ? tasks.map(task => <article key={task.id}>
      <div><h3>{task.title}</h3>{task.description && <p>{task.description}</p>}
        <RecordFacts items={[
          ['Assigned',task.createdAt&&<SchoolTimestamp at={task.createdAt}/>],
          [task.status!=='Completed'&&task.dueDate&&task.dueDate<today?'Overdue':'Due date',task.dueDate&&<RecordDate day={task.dueDate}/>],
          ['Last submission',task.lastSubmittedAt&&<SchoolTimestamp at={task.lastSubmittedAt}/>],
          ['Completed',task.completedAt&&<SchoolTimestamp at={task.completedAt}/>],
        ]}/>
      </div>
      <span data-task-status={task.status}>{task.control??(task.status==='Submitted'?'Awaiting review':task.status)}</span>
    </article>) : <AppEmpty compact title="No tasks assigned yet">Work from your school will appear here.</AppEmpty>}
  </AppSection>;
}
