import {RecordTime} from '@/shared/ui/record-facts';

export function ActivityTime({at,timezone}:{at?:string;timezone:string}) {
  if(!at || !Number.isFinite(Date.parse(at))) return null;
  return <small className="setup-activity-time">
    <RecordTime at={at} timezone={timezone||'UTC'}/>{timezone?' school time':' UTC'}
  </small>;
}
