'use client';

import {useEffect, useEffectEvent, useId, useRef, useState, type FormEvent, type ReactNode} from 'react';
import {useRouter} from 'next/navigation';
import {Building2, Camera, Check, CheckCircle2, ChevronRight, Copy, KeyRound, Mail, Pencil, ShieldCheck, UserRound} from 'lucide-react';
import {accountProfileLimits, type AccountProfileData, type AccountProfileUpdate} from '@/features/account/lib/profile';
import {teacherPhotoBucket, teacherPhotoExtensions, teacherPhotoLimit} from '@/features/teacher/lib/profile-photo';
import {browserSupabase} from '@/shared/lib/supabase/browser';
import {AppLoading} from '@/shared/ui/workspace-data';
import {ProfileAvatar} from './profile-avatar';
import {AlumniPreferencesLink} from './alumni-preferences-link';
import './account-profile.css';

type AccountProfileProps = {
  name: string;
  email?: string;
  school?: string;
  role?: string;
  department?: string;
  campuses?: readonly string[];
  academicYear?: string;
  context?: {label: string; value: string};
  photoUrl?: string;
  schoolDirectory?: boolean;
  readOnly?: boolean;
  workspaceActions?: ReactNode;
  securityActions?: ReactNode;
  sessionActions?: ReactNode;
  onSaved?: (profile: {name: string; photoUrl?: string}) => void;
};

type ProfileDraft = Pick<AccountProfileData, 'name' | 'phone' | 'bio' | 'contactEmail'>;
type ProfileReply = {profile: AccountProfileData};
type Feedback = {text: string; error?: boolean};

const profileEndpoint = '/api/account/profile';
const photoEndpoint = '/api/account/profile-photo';
const jsonHeaders = {'Content-Type': 'application/json'};

async function readReply<T>(response: Response, fallback: string) {
  const reply = await response.json().catch(() => null);
  if (!response.ok || !reply) throw new Error(typeof reply?.error === 'string' ? reply.error : fallback);
  return reply as T;
}

function ProfileRow({label, children}: {label: string; children: ReactNode}) {
  return <div className="account-profile-row"><dt>{label}</dt><dd>{children}</dd></div>;
}

function ProfileFeedback({feedback}: {feedback: Feedback}) {
  return <p className="account-profile-feedback" data-error={feedback.error || undefined}
    role={feedback.error ? 'alert' : 'status'}>
    {!feedback.error && <CheckCircle2 size={16} aria-hidden="true"/>}
    <span>{feedback.text}</span>
  </p>;
}

export function AccountProfile({
  name, email, school, role, department, campuses, academicYear, context, photoUrl, schoolDirectory, readOnly = false,
  workspaceActions, securityActions, sessionActions, onSaved,
}: AccountProfileProps) {
  const router = useRouter();
  const contactHintId = useId();
  const photoPicker = useRef<HTMLInputElement>(null);
  const nameField = useRef<HTMLInputElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(false);
  const [profile, setProfile] = useState<AccountProfileData>();
  const [loadError, setLoadError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [draft, setDraft] = useState<ProfileDraft | null>(null);
  const [photoChange, setPhotoChange] = useState<File | null>();
  const [preview, setPreview] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>();
  const [photoError, setPhotoError] = useState('');
  const [copiedEmail, setCopiedEmail] = useState<Feedback>();
  const [resetBusy, setResetBusy] = useState(false);
  const [resetFeedback, setResetFeedback] = useState<Feedback>();
  const editing = !readOnly && draft !== null;
  const loading = !readOnly && !profile && !loadError;
  const account = readOnly ? undefined : profile;
  const displayName = account?.name || name;
  const signInEmail = account?.email || email || '';
  const currentPhoto = account ? account.photoUrl : photoUrl;
  const displayedPhoto = editing && photoChange !== undefined ? preview : currentPhoto;
  const assignments = [
    ['Department', department],
    ['Campuses', campuses?.join(', ')],
    ['Academic year', academicYear],
    [context?.label, context?.value],
  ].filter((row): row is [string, string] => Boolean(row[0] && row[1]));
  const reportLoaded = useEffectEvent((account: AccountProfileData) => {
    onSaved?.({name: account.name || name, photoUrl: account.photoUrl});
  });

  useEffect(() => {
    if (readOnly) return;
    const controller = new AbortController();
    async function loadProfile() {
      try {
        const response = await fetch(profileEndpoint, {signal: controller.signal, cache: 'no-store'});
        const {profile: account} = await readReply<ProfileReply>(response, 'Your profile could not load.');
        if (controller.signal.aborted) return;
        setProfile(account);
        reportLoaded(account);
      } catch (error) {
        if (!controller.signal.aborted) {
          setLoadError(error instanceof Error && !(error instanceof TypeError) ? error.message : 'Your profile could not load. Try again.');
        }
      }
    }
    void loadProfile();
    return () => controller.abort();
  }, [readOnly, attempt]);

  useEffect(() => {
    if (!(photoChange instanceof File)) {
      setPreview('');
      return;
    }
    const url = URL.createObjectURL(photoChange);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [photoChange]);

  useEffect(() => {
    if (editing) nameField.current?.focus({preventScroll: true});
    else if (wasEditing.current) editButton.current?.focus({preventScroll: true});
    wasEditing.current = editing;
  }, [editing]);

  useEffect(() => {
    if (!copiedEmail) return;
    const timer = window.setTimeout(() => setCopiedEmail(undefined), 1500);
    return () => window.clearTimeout(timer);
  }, [copiedEmail]);

  function beginEdit() {
    if (!profile || readOnly) return;
    setFeedback(undefined);
    setPhotoError('');
    setDraft({
      name: displayName, phone: profile.phone, bio: profile.bio, contactEmail: profile.contactEmail,
    });
  }

  function endEdit() {
    setDraft(null);
    setPhotoChange(undefined);
    setPhotoError('');
  }

  function choosePhoto(file: File | undefined) {
    if (!file) return;
    if (!Object.hasOwn(teacherPhotoExtensions, file.type) || file.size > teacherPhotoLimit || !file.size) {
      setPhotoError('Choose a JPG, PNG or WebP image up to 5 MB.');
      return;
    }
    setPhotoError('');
    setPhotoChange(file);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || !profile || readOnly || busy) return;
    const displayName = draft.name.trim();
    if (!displayName) {
      setFeedback({text: 'Enter your display name.', error: true});
      nameField.current?.focus();
      return;
    }
    setBusy(true);
    setFeedback(undefined);
    let uploadedPath: string | undefined;
    let updateStarted = false;
    let rejected = false;
    try {
      if (photoChange instanceof File) {
        const prepared = await fetch(photoEndpoint, {
          method: 'POST', headers: jsonHeaders, body: JSON.stringify({type: photoChange.type}),
        });
        const {path, token} = await readReply<{path: string; token: string}>(prepared, 'Your photo could not be prepared.');
        uploadedPath = path;
        const {error} = await browserSupabase().storage.from(teacherPhotoBucket)
          .uploadToSignedUrl(path, token, photoChange, {contentType: photoChange.type});
        if (error) throw new Error('Your photo could not upload. Try again.');
      }

      updateStarted = true;
      const updates: AccountProfileUpdate = {
        name: displayName, phone: draft.phone.trim(), bio: draft.bio.trim(), contactEmail: draft.contactEmail.trim(),
        ...(uploadedPath || photoChange === null ? {photoPath: uploadedPath ?? null} : {}),
      };
      const response = await fetch(profileEndpoint, {
        method: 'PATCH', headers: jsonHeaders, body: JSON.stringify(updates),
      });
      rejected = !response.ok;
      const {profile: updated} = await readReply<ProfileReply>(response, 'Your changes could not be saved.');
      setProfile(updated);
      onSaved?.({name: updated.name || name, photoUrl: updated.photoUrl});
      endEdit();
      setFeedback({text: 'Changes saved.'});
      router.refresh();
    } catch (error) {
      if (uploadedPath && (!updateStarted || rejected)) {
        void fetch(photoEndpoint, {
          method: 'DELETE', headers: jsonHeaders, body: JSON.stringify({path: uploadedPath}),
        }).catch(() => {});
      }
      setFeedback({text: error instanceof Error && !(error instanceof TypeError) ? error.message : 'Your changes could not be saved. Try again.', error: true});
    } finally {
      setBusy(false);
    }
  }

  async function sendPasswordReset() {
    if (readOnly || !profile?.canResetPassword || !profile.email || resetBusy) return;
    setResetBusy(true);
    setResetFeedback(undefined);
    try {
      const {error} = await browserSupabase().auth.resetPasswordForEmail(profile.email, {
        redirectTo: location.origin + '/auth/callback?next=/reset-password',
      });
      if (error) throw error;
      setResetFeedback({text: 'Password reset instructions sent. Check your inbox.'});
    } catch {
      setResetFeedback({text: 'The reset email could not be sent. Try again in a moment.', error: true});
    } finally {
      setResetBusy(false);
    }
  }

  async function copySignInEmail() {
    try {
      await navigator.clipboard.writeText(signInEmail);
      setCopiedEmail({text: 'Email address copied.'});
    } catch {
      setCopiedEmail({text: 'Couldn’t copy the email address.', error: true});
    }
  }

  return <div className="account-profile">
    <header className="account-profile-identity">
      <span className="account-profile-avatar" aria-hidden="true">
        <ProfileAvatar name={displayName} photoUrl={displayedPhoto}/>
      </span>
      <div className="account-profile-heading">
        <h3>{displayName}</h3>
        {role && <p>{role}</p>}
      </div>
      {!editing && !readOnly && <button ref={editButton} type="button" className="button account-profile-edit"
        disabled={!profile} onClick={beginEdit}><Pencil size={15} aria-hidden="true"/>Edit profile</button>}
    </header>

    {loading && <AppLoading label="Loading your profile…"/>}
    {!readOnly && loadError && <div className="account-profile-load-error">
      <ProfileFeedback feedback={{text: loadError, error: true}}/>
      <button type="button" className="button" onClick={() => {setLoadError(''); setAttempt(value => value + 1);}}>Try again</button>
    </div>}

    {editing && draft && account && <form className="account-profile-form" onSubmit={save} aria-busy={busy}>
      <fieldset disabled={busy}>
        <div className="account-profile-photo-actions">
          <input ref={photoPicker} type="file" accept={Object.keys(teacherPhotoExtensions).join(',')} hidden
            onChange={event => {choosePhoto(event.currentTarget.files?.[0]); event.currentTarget.value = '';}}/>
          <button type="button" className="button" onClick={() => photoPicker.current?.click()}>
            <Camera size={16} aria-hidden="true"/>{displayedPhoto ? 'Change photo' : 'Add photo'}
          </button>
          {photoChange !== undefined
            ? <button type="button" className="button" onClick={() => {setPhotoChange(undefined); setPhotoError('');}}>Undo photo change</button>
            : (account.photoPath || account.photoUrl) && <button type="button" className="button" onClick={() => {setPhotoChange(null); setPhotoError('');}}>Remove photo</button>}
        </div>
        {photoError && <ProfileFeedback feedback={{text: photoError, error: true}}/>}
        <div className="account-profile-fields">
          {schoolDirectory && <small className="account-profile-wide-field">Your display name, photo, phone number and bio can appear in your school directory.</small>}
          <label>Display name<input ref={nameField} autoComplete="name" maxLength={accountProfileLimits.name} required value={draft.name}
            onChange={event => setDraft({...draft, name: event.target.value})}/></label>
          <label>Phone number<input type="tel" autoComplete="tel" maxLength={accountProfileLimits.phone} placeholder="Add a phone number" value={draft.phone}
            onChange={event => setDraft({...draft, phone: event.target.value})}/></label>
          <label className="account-profile-wide-field">Contact email<input type="email" autoComplete="email" maxLength={accountProfileLimits.contactEmail}
            placeholder="Add a contact email" value={draft.contactEmail} aria-describedby={contactHintId}
            onChange={event => setDraft({...draft, contactEmail: event.target.value})}/>
            <small id={contactHintId}>Your sign-in email is managed separately.</small>
          </label>
          <label className="account-profile-wide-field">About me<textarea rows={3} maxLength={accountProfileLimits.bio}
            placeholder="Add a short bio" value={draft.bio} onChange={event => setDraft({...draft, bio: event.target.value})}/></label>
        </div>
      </fieldset>
      {feedback && <ProfileFeedback feedback={feedback}/>}
      <div className="account-profile-save">
        <button type="button" className="button" disabled={busy} onClick={() => {endEdit(); setFeedback(undefined);}}>Cancel</button>
        <button type="submit" className="button primary" disabled={busy}>{busy ? 'Saving…' : 'Save changes'}</button>
      </div>
    </form>}

    {!editing && <>
      {(account || signInEmail) && <section className="account-profile-section" aria-label="Personal details">
        <h4><UserRound size={16} aria-hidden="true"/>Personal details</h4>
        <dl>
          {signInEmail && <ProfileRow label="Sign-in email">
            <div className="account-profile-email">
              <span>{signInEmail}</span>
              <button className="account-profile-copy" type="button" aria-label="Copy sign-in email"
                title={copiedEmail?.text ?? 'Copy sign-in email'} onClick={() => void copySignInEmail()}>
                {copiedEmail && !copiedEmail.error ? <Check size={15} aria-hidden="true"/> : <Copy size={15} aria-hidden="true"/>}
              </button>
              {copiedEmail && <span className="account-profile-copy-message" aria-hidden="true">
                {copiedEmail.error ? 'Couldn’t copy' : 'Copied'}
              </span>}
              <span className="app-sr-only" role="status">{copiedEmail?.text}</span>
            </div>
          </ProfileRow>}
          {account && <>
            <ProfileRow label="Contact email">{account.contactEmail || <span>Not added</span>}</ProfileRow>
            <ProfileRow label="Phone number">{account.phone || <span>Not added</span>}</ProfileRow>
            <ProfileRow label="About me">{account.bio || <span>Not added</span>}</ProfileRow>
          </>}
        </dl>
      </section>}
      {account?.pendingEmail && <p className="account-profile-pending"><Mail size={16} aria-hidden="true"/>
        <span>Email confirmation pending for <strong>{account.pendingEmail}</strong>.</span>
      </p>}
      {!readOnly && feedback && <ProfileFeedback feedback={feedback}/>}

      {(school || assignments.length > 0 || workspaceActions) && <section className="account-profile-section" aria-label="School access">
        <h4><Building2 size={16} aria-hidden="true"/>School access</h4>
        {(school || assignments.length > 0) && <dl>
          {school && <ProfileRow label="School">{school}</ProfileRow>}
          {assignments.map(([label, value]) => <ProfileRow key={label} label={label}>{value}</ProfileRow>)}
        </dl>}
        {workspaceActions && <div className="account-profile-tools">{workspaceActions}</div>}
      </section>}

      {!readOnly && <AlumniPreferencesLink/>}
      {(securityActions || account?.canResetPassword) && <details className="account-profile-security">
        <summary><ShieldCheck size={16} aria-hidden="true"/>Account security<ChevronRight size={15} aria-hidden="true"/></summary>
        <div className="account-profile-tools">
          {account?.canResetPassword && <div className="account-profile-reset">
            <div><strong>Password</strong><p>Get a secure reset link in your sign-in inbox.</p></div>
            <button type="button" className="button" disabled={resetBusy || Boolean(resetFeedback && !resetFeedback.error)}
              onClick={() => void sendPasswordReset()}>
              <KeyRound size={15} aria-hidden="true"/>{resetBusy ? 'Sending…' : 'Send reset link'}
            </button>
          </div>}
          {!readOnly && resetFeedback && <ProfileFeedback feedback={resetFeedback}/>}
          {securityActions}
        </div>
      </details>}
      {sessionActions && <footer className="account-profile-session">{sessionActions}</footer>}
    </>}
  </div>;
}
