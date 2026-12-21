'use client';

import {useState} from 'react';
import type {AlumniChoice} from '@/features/alumni/lib/alumni-consent';
import {academicRequest, useAcademicResource} from '@/shared/hooks/use-academic-resource';
import {DashIcon as Icon} from '@/shared/ui/dashboard-icons';
import {RecordTime} from '@/shared/ui/record-facts';
import {AppError, AppLoading} from '@/shared/ui/workspace-data';
import './alumni-consent.css';

const endpoint = '/api/account/alumni-consent';
type Preferences = {choices: AlumniChoice[]};
type Action = AlumniChoice['history'][number]['action'];
const statuses = {not_joined: 'Not opted in', opted_in: 'Opted in', withdrawn: 'Withdrawn'};

const sampleGraduate: AlumniChoice = {
  link: 'sample-graduate', school: 'Greenfield School', campus: 'Main campus', batch: 2025,
  name: 'Riya Kapoor', email: 'riya@example.com', status: 'not_joined', revision: 0,
  changedAt: null, canJoin: true, history: [],
};

function sampleUpdate(choice: AlumniChoice, action: Action): Preferences {
  const at = new Date().toISOString();
  return {choices: [{
    ...choice, status: action === 'opt_in' ? 'opted_in' : 'withdrawn', revision: choice.revision + 1,
    changedAt: at, history: [{action, at}, ...choice.history],
  }]};
}

export function AlumniConsent({link, sample = false}: {link?: string; sample?: boolean}) {
  const preferences = useAcademicResource<Preferences>(sample ? undefined : endpoint, false, []);
  const [updated, setUpdated] = useState<Preferences>();
  const [confirming, setConfirming] = useState<string>();
  const [saving, setSaving] = useState<string>();
  const [error, setError] = useState('');
  const data = updated ?? (sample ? {choices: [sampleGraduate]} : preferences.data);
  const choices = data?.choices.filter(choice => link === undefined || choice.link === link);

  async function save(choice: AlumniChoice, action: Action) {
    if (saving) return;
    setSaving(choice.link);
    try {
      const result = sample ? sampleUpdate(choice, action) : await academicRequest<Preferences>(endpoint, {
        method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({action, link: choice.link, revision: choice.revision}),
      });
      setUpdated(result);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Check your current choice and try again.');
    } finally {
      setConfirming(undefined);
      setSaving(undefined);
    }
  }

  function reload() {
    setError('');
    setUpdated(undefined);
    preferences.reload();
  }

  return <section id="family-alumni" className="alumni-consent" aria-labelledby="alumni-consent-heading"
    data-ph-no-capture data-ph-no-record>
    <header>
      <h2 id="alumni-consent-heading"><Icon name="mail"/> Alumni invitations</h2>
      {sample && <p>Graduate preview. Your choices here are only for this demo.</p>}
    </header>
    {preferences.loading && <AppLoading label="Checking your preferences…"/>}
    {(preferences.error || error) && <AppError title={error ? 'We couldn’t confirm your change' : 'Preferences unavailable'}
      message={error || preferences.error} onRetry={reload}/>}
    {choices?.length === 0 && <p>No alumni invitations are available for this account.</p>}
    {choices?.map(choice => {
      const optedIn = choice.status === 'opted_in';
      const confirm = confirming === choice.link;
      const busy = saving === choice.link;
      return <article key={choice.link} aria-label={choice.school}>
        <div className="alumni-consent-row">
          <h3>{choice.school}</h3>
          <span role="status" className="alumni-consent-status" data-state={choice.status}>{statuses[choice.status]}</span>
        </div>
        <p><strong>{choice.name}</strong> · {choice.campus} · Class of {choice.batch}</p>
        {choice.email && <p>Verified email <strong>{choice.email}</strong></p>}
        <p>{optedIn ? 'Outreach staff' : 'If you opt in, Outreach staff'} assigned to this campus can see your name,
          campus, graduation year and verified email to invite you to events and mentoring.</p>
        <p>Your academic records stay private. You can withdraw consent at any time.</p>
        {confirm && <p role="status"><strong>Allow {choice.school} to email you about events and mentoring?</strong></p>}
        <div className="alumni-consent-actions">
          {optedIn
            ? <button type="button" className="button" disabled={!!saving || !!error} onClick={() => save(choice, 'withdraw')}>
                {busy ? 'Withdrawing…' : 'Withdraw consent'}
              </button>
            : choice.canJoin
              ? <>
                  <button type="button" className={confirm ? 'button' : 'button primary'} disabled={!!saving || !!error}
                    onClick={() => setConfirming(confirm ? undefined : choice.link)}>
                    {confirm ? 'Cancel' : choice.status === 'withdrawn' ? 'Opt in again' : 'Opt in'}
                  </button>
                  {confirm && <button type="button" className="button primary" disabled={!!saving} onClick={() => save(choice, 'opt_in')}>
                    {busy ? 'Saving…' : 'Confirm opt-in'}
                  </button>}
                </>
              : <p>Opt-in is unavailable for this account. Contact your school office for help.</p>}
        </div>
        {choice.history.length > 0 && <details>
          <summary>Consent history</summary>
          <ol>{choice.history.map(({action, at}, index) => <li className="alumni-consent-row" key={at + index}>
            <span>{action === 'opt_in' ? 'Opted in' : 'Withdrew consent'}</span>
            <span><RecordTime at={at} timezone="Asia/Kolkata"/> IST</span>
          </li>)}</ol>
        </details>}
      </article>;
    })}
  </section>;
}
