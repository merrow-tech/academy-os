# Supabase connection

## Workspace write permissions

New installs use `schema.sql`. On an existing database, deploy the workspace API that uses server-only writes, then apply `migrations/20261125154031_restrict_workspace_writes.sql` and run `verify.sql`. Confirm that `SUPABASE_SERVICE_ROLE_KEY` is available to the Next.js server before deploying. Authenticated owners keep row-scoped reads. Browser roles must have no INSERT, UPDATE, or DELETE access, including column grants. The server validates registration and updates and keeps owner and revision filters on saves. Invitation writes continue through the existing server-only functions.

Intended project: `gbmnaunmwczatheeqjil`.

The project uses `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` in browser code. The server needs `SUPABASE_SERVICE_ROLE_KEY` for workspace mutations, invitations and signing setup files.

## Current verification status

- **2026-11-16 storage repair:** administrative project access is now available. The missing private `staff-task-submissions` bucket and owner-scoped INSERT/SELECT policies were created using `staff-task-storage.sql`. Remote inspection confirmed `public=false` and a 10 MB bucket limit; campus photos retain their separate 5 MB application limit. An end-to-end upload/download in the owner's signed-in session remains to be verified.
- The connection notes below describe the earlier initial setup and its limitations; they do not supersede this storage repair.
- Official `@supabase/supabase-js` 2.119.0 and `@supabase/ssr` 0.12.7 installed and pinned; registry archive integrity verified.
- Next.js production build and TypeScript checks pass.
- The project's HTTP gateway responds to an unauthenticated health request with the expected missing-key response.
- The connected Supabase account does **not** have permission to inspect this project. No schema changes have been made remotely.
- Public-key Auth settings requests could not be completed from this environment. Live signup, token refresh, password recovery and database isolation have not been verified against the target.
- `NEXT_PUBLIC_SUPABASE_ENABLED=false` preserves the working local preview until the schema and Auth configuration can be verified. Setting the flag alone does not create the database tables.

## Prepared integration

- Browser and per-request server clients; Next.js 16 proxy with Auth-server user verification, cookie refresh and private cache headers.
- Live owner signup, confirmation code / confirmation-link callback, password sign-in, recovery and reset screen.
- Server-side workspace routes with authenticated identity, same-origin mutation checks and an HttpOnly workspace selector cookie.
- Owner-scoped workspace configuration persistence with revision checks to detect concurrent updates. Failed saves remain visible and stop further writes until reload.
- Browser clients use the publishable key. Server routes verify the signed-in account before using the service role.

`schema.sql` creates `public.academyos_workspaces`, which stores school state in JSONB. `invitations.sql` links accepted staff invitations to workspace roster records. The owner manages school setup, and each accepted staff account gets the dashboard for its assigned role.

RLS lets signed-in owners read metadata for their own workspace. The workspace API handles creation and setup updates after verifying the signed-in account and confirmed email. It returns only setup data.

## Complete the live connection

1. Connect the Supabase account that owns this project. Alternatively, run `schema.sql` in this project's SQL editor.
2. Confirm email/password sign-in and email confirmation are configured in Supabase Auth.
3. Add `http://localhost:3000/auth/callback` to the Auth redirect URL allow list. Include the final deployment's callback when deploying. Keep URL allow lists restricted to intended origins.
4. Default confirmation-link emails work with `/auth/callback`. Code entry requires the confirmation email template to include the email token. A six-digit demo code is never accepted in live mode.
5. Verify the table, policies and grants with `verify.sql`, run Auth signup/confirmation/sign-in, then check two separate school owners cannot access each other's rows.
6. Run Supabase security advisors. Only after these pass, set `NEXT_PUBLIC_SUPABASE_ENABLED=true` and restart the local Next.js server.

Do not upload the Greenfield demo dataset automatically. A new live owner begins with a new, empty school configuration. Existing browser-local preview records remain local when switching modes.


Implementation references: [Supabase SSR clients](https://supabase.com/docs/guides/auth/server-side/creating-a-client), [Row Level Security](https://supabase.com/docs/guides/database/postgres/row-level-security).

## Account signup verification

Apply `account-signup-rate.sql` and `account-signup-verification.sql` to the intended Supabase database. Enable new users and email confirmation in Supabase Auth. Set the email OTP length to 6, the minimum email resend interval to 30 seconds, and the email OTP expiry to 3600 seconds. If you use a different expiry, set `SIGNUP_EMAIL_OTP_EXPIRY_SECONDS` to the same value in the Next.js server environment. Configure the [confirmation template and callback allow list](email-templates/README.md#account-signup-verification).

Vercel supplies the IP used for signup rate limiting. In self-hosted production, configure your ingress to overwrite a dedicated header with one client IP, restrict access to the app to that ingress, and set `TRUSTED_SIGNUP_IP_HEADER` to the header name. Signup returns 503 when production cannot verify the client IP. The app allows up to five code attempts, five sends per hour per email, and 20 sends per hour per IP. Supabase applies its own limits to Auth requests.

Password signup creates an unconfirmed Auth user and sends one email. The user verifies on `/signup` or through the link in the email. A signup pending cookie resumes verification on refresh and does not grant access to a workspace.

For local development, connect Next.js to the loopback URL of a local Supabase CLI stack with Mailpit enabled. Apply both signup SQL files, allow `http://127.0.0.1:3000/auth/callback`, and configure `auth.email.template.confirmation` in the local Supabase config with the subject above and `content_path = "./supabase/email-templates/confirm-owner.html"`. Set `NEXT_PUBLIC_SUPABASE_ENABLED=true`, `NEXT_PUBLIC_ACCOUNT_SIGNUP_ENABLED=true`, and `NEXT_PUBLIC_SIGNUPS_PAUSED=false` in Next.js. Use the local Supabase project's URL and keys. Open Mailpit at `http://127.0.0.1:54324` to read the email. Signup on a localhost app blocks email delivery through hosted Supabase.

## Google sign-in for local development

1. In Google Auth Platform, configure the consent screen and create a **Web application** OAuth client. If the app is in Testing, add the Google accounts that will test sign-in. Use the Supabase Google provider’s callback URL as the authorized redirect URI in Google Cloud (`https://<project-ref>.supabase.co/auth/v1/callback` for a hosted project).
2. Set the client ID and secret in **Supabase → Authentication → Sign In / Providers → Google**. Add the exact local AcademyOS callback to Supabase’s Redirect URLs, such as `http://127.0.0.1:3000/auth/callback`. Google Cloud receives the Supabase callback and Supabase sends the browser back to the AcademyOS callback.
3. For a shared backend whose public signups are paused, disable **Allow new users to sign up** in Supabase before enabling Google. That setting also affects local clients connected to the same backend. Use a separate development project to test new-account creation.
4. Set `NEXT_PUBLIC_GOOGLE_AUTH_ENABLED=true` alongside `NEXT_PUBLIC_SUPABASE_ENABLED=true` in the local `.env.local` and restart Next.js. Test with an existing account that belongs to an AcademyOS school.

[Supabase Google provider setup](https://supabase.com/docs/guides/auth/social-sign-in/auth-google) · [Redirect URL configuration](https://supabase.com/docs/guides/auth/redirect-urls)


## Schema applied by project owner

The project owner ran `schema.sql` successfully in the target SQL Editor. Live Supabase mode is now enabled in the local environment. The migration result was reported by the owner; direct remote schema/RLS verification is still pending.

This agent's execution environment returns `EACCES` for outbound Supabase requests, and the plugin connection is currently unavailable. Run the Next.js dev server from your own terminal to allow its server-side Supabase calls. Open `/api/connection` to inspect Auth reachability and anonymous table restrictions. A successful status check is a prerequisite to testing real signup, but does not replace a two-user RLS test.

Add `http://localhost:3000/auth/callback` to Supabase Auth redirect URLs before using confirmation and recovery links. The shared demo password is not accepted in live mode. Use the password you enter during real registration.

## Confirmation email delivery

A successful signup or resend response acknowledges the request; it does not prove inbox delivery. The registration page states this explicitly. Confirmation emails may contain a link only. Code entry works only when the confirmation template includes `{{ .Token }}`.

If no email arrives, inspect Authentication logs and the mail provider delivery logs. Check whether the address already has a confirmed account, in which case the owner should sign in. Verify custom SMTP configuration: Supabase's built-in mail service only delivers to project team addresses and is rate limited. Configure custom SMTP to send to other school owners. Do not disable email verification to work around delivery failures.

See [SMTP configuration](https://supabase.com/docs/guides/auth/auth-smtp) and [email templates](https://supabase.com/docs/guides/auth/auth-email-templates).

## Staff task attachments

The private `staff-task-submissions` bucket also stores school setup files. Run `staff-task-storage.sql` when provisioning a new project. Existing staff task objects retain their paths and data. The setup file endpoint issues individual signed upload tokens and download URLs for school logos, campus images, and school certificates. Saved setup files in the older path format remain accessible through that endpoint.

## Setup-only School Admin

1. Apply `invitations.sql` and the scoped teaching invitation migration before deploying their application changes.
2. Deploy the application with the setup-only workspace API and signed setup file endpoint.
3. Apply `migrations/20261125154031_restrict_workspace_writes.sql` if it has not already run. Then apply `migrations/20261125160536_school_admin_setup_only.sql` to restrict direct database reads to owner-scoped workspace metadata and remove the old Storage policies.
4. Run `verify.sql`. The authenticated role should be able to read workspace metadata only. Check that a School Admin can edit setup and see a saved logo or certificate, and that an invited Director or Teacher can still open their assigned dashboard.

The setup API preserves staff tasks and department records on save. Existing operational activity stays in storage. The setup console shows changes recorded through the setup flow after this update.

### Multiple workspace roles

In **People & invitations**, open **Manage roles** for a school owner or a teammate who has accepted an invitation. School Admin can add or remove Teacher and Director roles. Class and subject assignments are still managed in **Classes & rosters**. Accounts with more than one dashboard can switch from the account menu within that school.

Role assignments use the existing workspace JSONB field and require the setup-only database protections above. The server ties each assignment to the workspace roster entry and verified account. It checks the assignment on each protected route so changing or clearing the selected role cookie cannot grant access.

## Connected timetable and attendance

Apply `migrations/20261125164059_connected_timetable_attendance.sql` before deploying the timetable and attendance routes. It creates private timetable periods, attendance registers, and per-student attendance entries. Only the service role can access those tables and their write functions directly. The routes verify the school owner or the teacher's current membership and matching class and subject assignment.

School Admin creates dated periods under **Academics → Timetable**. The teacher opens a period from **My day**, **Timetable**, or **Attendance**. A saved draft locks changes to the period. The teacher can update the draft and then finalize the register. Finalized registers cannot be changed through these routes. Offline edits are kept in the open tab until the teacher reconnects and saves.

Recurring schedules, attendance corrections, and offline synchronization are outside this release.

### Period substitutions

Apply `migrations/20261125173104_period_substitutions.sql` after the connected timetable migration and before deploying the substitution routes. An accepted **Front office** account can assign or remove cover under **Staff → Substitutions**. A substitute must have active Teacher access in the same school. Directors can review the day's coverage from their own dashboard.

Cover assigns one dated period. The substitute can record attendance for that period. Class and subject assignments stay as configured, and the original teacher's timetable slot stays reserved. The database blocks conflicting periods and prevents changing the cover once attendance has been saved.

This release assigns cover directly through the front office. Teacher acceptance, notifications, and Vice Principal overrides are still pending.

## Connected homework

Apply `migrations/20261125232022_connected_homework.sql` before deploying the homework routes. It creates service-role-only tables for homework and per-student reviews. The server checks the verified teacher's school membership, authorship, and the current class and subject assignment on each request.

Under **Teacher → Homework**, select a class and subject, save a draft, then publish it. Publishing fixes the assignment details and opens the student work register. Teachers can record handed-in work, whole-point scores, and private feedback for students on the current roster. Closing homework still allows grading work already collected. Student uploads and access through parent or student accounts are pending.

## Connected gradebook

Apply `migrations/20261125233746_connected_gradebook.sql` before deploying the gradebook routes. It creates private marks windows and per-student entries accessed through the server only.

In the Director workspace, open **School work → Marks windows** to schedule entry dates for a verified teacher's current class and subject assignment. Both dates are inclusive in the school's time zone. The Director can see completion totals and close entry early. The teacher opens **Teaching & learning → Gradebook** to save a draft or submit the complete roster. Missing entries stay separate from zero scores, absences and exemptions. Submission locks the sheet and preserves the submitted count. Corrections, approval, and result publication are separate workflows that are still pending.

## Director Today

Apply `migrations/20261125235318_director_today.sql` after the timetable, attendance, substitutions, homework and gradebook migrations. It adds service-role-only reporting functions and a private log for viewing named absences.

The Director workspace updates during the school day and can be filtered by campus. Its student totals use each student's latest finalized period mark and count late students as on site. Periods that have ended without a finalized register appear in **Needs attention**. A Director can open recorded absences for a finalized period and view the matching students on the current class roster. Each opening is logged with the Director account, period and time.

## Connected family portals

Apply `migrations/20261126001046_connected_family_portals.sql` after the timetable, attendance, substitutions and homework migrations. It creates private portal links, records school approval and account acceptance, and stores school notices.

School Admin opens **People & invitations → Students → Family access**, selects the student record, approves the parent, guardian or student email, and shares the **Family portal** link. Families sign in with the approved verified email or choose **Family** when signing up. The signed-in person accepts each link separately. Guardians with several approved children can switch between them. School Admin can revoke a link and enable each portal in **School appearance & settings**. Direct student access defaults to Class 6 and supports a school-set minimum from Class 1 to Class 12.

Directors can publish or withdraw school-wide notices under **Family notices**. The portal shows only the selected student's finalized attendance, their current class timetable, published homework and school notices. Homework uploads, marks publication and email delivery for family invitations are still pending.

## Connected admissions

Apply `migrations/20261126004114_connected_admissions.sql` before deploying admissions. It creates private applications, a stage history and a transaction that enrolls a student in an existing section.

Active **Admissions** and **Front office** staff can log enquiries, set follow-up dates, advance or withdraw applications, and enroll students after recording a verified external Finance receipt reference. Directors see aggregate counts only. Enrollment requires a unique school admission number and a section for the requested grade. It updates the existing student roster atomically.

Integrated collection, document checklists, seat targets, and automatic family access are pending. Schools can approve family access separately from the student roster.

## Connected fee ledger

Apply `migrations/20261126004744_connected_fees.sql` after the family portals migration and before deploying the fee ledger. Finance staff can issue individual INR charges, record cash, bank or UPI payments received elsewhere, and reverse a recorded receipt with a reason. A reversal restores the ledger balance and preserves the original receipt.

Directors see school-wide collection and outstanding totals. Verified guardians can see statements and recorded receipts for each linked child. Student accounts have no fee access. Online checkout, webhooks, refunds, fee plans and concessions are pending.

## Teaching assignments on invitations

After applying `invitations.sql`, apply `migrations/20261125154758_scoped_teacher_invitations.sql` before deploying the teacher invite form. It adds a service-role-only function that saves the teacher's assignments with the pending invitation in a single transaction. Existing invitations keep using the current function when no assignments are selected. After the invitation is accepted, the teacher's existing **My classes** page reads their class and subject assignments.

## Student promotion and academic year rollover

Apply `migrations/20261215010000_student_rollover.sql` after Student Master Register, transfers, report cards and attendance. It adds two private tables, a service-only rollover function and a change to the enrolment history trigger. The migration creates no batches and moves no students.

The school owner opens **Academic year → Student promotion & rollover**. Active Admissions and Front Office staff assigned to every campus can also open it from the **Student Master Register**. All campuses share one academic year. A single authorized registrar can prepare and approve a batch in separate steps.

1. Set a new year name and dates after the current year. Assign each campus student to a class, complete outstanding transfers and publish or discard draft report cards first.
2. Check the proposed classes. Promote advances one grade, retain keeps the current class, transfer moves to another class in the same grade and graduate removes the student from active class and campus rosters. Existing students keep their identity and general or RTE seat category. Add missing destination sections in Classes & rosters before planning.
3. Save a school-wide preview. Check the class and campus changes for every student before approving. To change a saved plan, cancel it and prepare a new one. A roster, capacity or academic configuration change requires a fresh preview.
4. If the school year has started, confirmation applies the whole batch immediately. For an approved future year, return and select **Apply rollover** during that year. There is no automatic activation. Even on a later application, enrolment history uses the approved start date. Conflicting placements or attendance on or after that date block activation.
5. Add holidays for the new year. Subjects, working days, grades, sections and teaching assignments carry forward. Batch history keeps the original and destination placements, outcomes, actions and timestamps. Reads and individual placement changes are logged in `academyos_student_rollover_events`.

Run `node scripts/qa/student-rollover-db.cjs` from the desktop directory with `PGLITE_MODULE` pointing to a local `@electric-sql/pglite` installation. For the interactive sample tests, start the local dev server with Supabase disabled on port 3289 and run `node scripts/qa/student-rollover-ui.mjs`. Set `EDGE=1` to use installed Edge. The samples only change in memory.

## Student record corrections and duplicate merges

Apply `migrations/20261215042836_student_corrections.sql` after the student rollover migration and the school modules it checks. The migration creates no requests and changes no student records.

Open **Student Master Register → Corrections & merges** in Admissions or Front Office. Choose **New request** or start from an enrolled student’s details. For a correction, compare the student’s name, date of birth and admission number against the original documents. For a merge, choose the record to keep first. Explain the reason for the request. The register stays unchanged until another active Admissions or Front Office staff member assigned to the campus approves. A decline requires a reason.

- Birth dates stay in a private register table. An approved correction updates the current roster and any corresponding admitted application. Issued documents, historical reports and attendance retain the original details.
- Merges require matching campus, grade and seat category. Keep the record that holds the admission, family access or an earlier merge. Resolve pending transfers, conflicting records and active assignments first. The system checks these conditions again when the reviewer approves.
- Approval archives the duplicate, carries over compatible SR numbers, identifiers, birth dates, document versions and sibling links, and closes the old placement. Enrolment history labels previously merged records with their original admission numbers, subject to both current and historical campus access. The archived student ID cannot be reused.
- **History** shows both identities, the reason, reviewer, time and decision. A move away from the original campus automatically closes pending requests. The private corrections table holds the snapshots and source references. `academyos_student_correction_events` logs reads, submissions, decisions and automatic closures.

Run `node scripts/qa/student-corrections-db.cjs` with `PGLITE_MODULE` set as above. Run `node scripts/qa/student-corrections-ui.mjs` against the local sample server on port 3289 with Supabase disabled. The browser tests cover the Admissions and Front Office previews without using live student data.

## Alumni contact preferences

Apply `migrations/20261215060000_alumni_consent.sql` after student rollover, Admissions family onboarding and Alumni & Outreach mentoring, before releasing the updated app. The migration creates no opt-ins. Existing directory records remain available to assigned staff with email and phone hidden. Past mentoring requests keep their history and hide mentors without active consent.

1. A graduate signs in with the verified email on their accepted student link and opens **Alumni invitations**. Eligibility comes from an applied graduation decision. The former campus comes from the source class and the graduation year comes from the rollover start date.
2. **Confirm opt-in** shares the graduate’s name, verified email, campus and graduation year for event and mentoring invitations. This creates a separate directory record. A staff-entered record with the same campus and email is archived. Its other fields stay private.
3. Assigned Alumni & Outreach staff see who opted in and when. Only opted-in graduates can be selected as new mentors. Staff cannot change a graduate’s consent.
4. **Withdraw consent** removes the outreach contact and hides the mentor’s identity in past matches. The same account can still withdraw at `/dashboard/alumni` after the portal link is revoked or the email changes. Opting in again requires an eligible student link and creates a fresh profile.

The account shows the graduate’s own **Consent history**. The private `academyos_alumni_consent_events` table records each change with the actor, school, campus, student, link, profile, purpose, revision and time. A contact fingerprint prevents re-adding a withdrawn address manually. Academic records stay unchanged.

Run `node scripts/qa/alumni-consent-db.cjs` with `PGLITE_MODULE` set as above and `node scripts/qa/alumni-consent-api.cjs` from the desktop directory. Run `node scripts/qa/alumni-consent-ui.mjs` against a local preview server on port 3289 with Supabase disabled and Edge installed.

## Academic year and school calendar

Apply `migrations/20261215070000_academic_periods.sql` after the shared school calendar, exams, PTM and student rollover migrations, before deploying the app. Existing years can keep their current dates with no terms, assessment periods or campus exceptions.

In **Academic year**, add terms and select the term for each assessment period. Both end dates are inclusive. Two terms or two assessment periods cannot share a day. An assessment period must fit in its term. Use **Campus exceptions** for a local holiday or an extra working day, including reopening one campus on a school holiday. The reason is visible on that campus’s calendar. Move any scheduled classes before closing a campus.

The workspace save validates the full year. Calendar reads return only the periods intersecting the requested month and the exceptions for visible campuses. The timetable checks each class’s campus. Rollover preserves the previous calendar in the year snapshot and carries the working week into the new year with empty date lists.

From the desktop directory, run `node scripts/academic-timetable-review.cjs`, `node scripts/qa/academic-periods-api.cjs` and `node scripts/qa/academic-periods-db.cjs` with `PGLITE_MODULE` set as above for the database test. Run `node scripts/qa/academic-periods-ui.mjs` with Edge and a local preview server on port 3289 with Supabase disabled.

### Locking completed academic periods

After the academic periods migration, apply `migrations/20261215080000_academic_period_locks.sql` and then `migrations/20261215090000_locked_academic_records.sql` before deploying the app. Existing periods start open. The second migration installs the record guards and requires the timetable, attendance, homework, gradebook, report cards, lessons, calendar and exam tables.

In **Academic year → Terms & assessments**, the School Admin who owns the workspace can lock a saved period starting the day after its end date in the school’s timezone. A term protects all its assessments. Reopen the term first, then any independently locked assessment that needs changes. Each reopening requires a reason of 5–500 characters. Lock the period again after corrections.

The database checks both the previous and proposed dates, including both ends of a range. This covers changes to the school week, holidays, campus exceptions, calendar events, timetable, attendance, lessons, exam sessions, homework and reviews by due date, marks windows and their marks and reports. A marks window overlapping any locked day is protected in full. Complete corrections before applying a year rollover. Periods that are locked at rollover remain read-only in the archive.

**Period history** lists creations, edits, removals, locks, reopenings and archives from installation onward. The history stores the actor, time, prior and new values, and any reopening reason in the same transaction as the change. The shared school calendar shows the lock status. Only the workspace owner can read the history through the app.

Run `node scripts/qa/academic-period-locks-db.cjs` and `node scripts/qa/locked-academic-records-db.cjs` in addition to the academic year checks above. Both database suites use local PGlite.

### Teaching groups, electives and houses

Apply `migrations/20261215100000_academic_groups.sql` after house points, the workspace change feed, student rollover and academic period locking. The existing house list supplies each house’s name, campus and status. Existing houses start with no student limit until someone configures their roster.

Open **Academics → Groups & houses** as School Admin, or **Groups & houses** as a Principal or Front Office staff member. The owner can manage every campus in the school. Staff can only read or update groups and history for assigned campuses. A campus roster includes active teachers and enrolled students with a regular class on that campus. Group assignments leave the regular class, seat allocation and class teacher unchanged.

Set a student limit of 1 to 5,000. Teachers do not consume seats. Students can belong to multiple teaching groups and take different elective subjects. Remove a student from an existing house or same-subject elective before assigning another. Each change records the previous and new membership, name, subject and capacity with an actor and timestamp. The database checks group revisions and serializes edits within the school.

Transfers, graduation and changes to staff eligibility release assignments that no longer qualify. Removing a subject or applying a year rollover archives its teaching groups and electives. Eligible house memberships continue through rollover. Archiving a house releases its roster and restoring it leaves seats empty. Archived groups keep their history.

From the desktop directory run `node scripts/qa/academic-groups-api.cjs`, `node scripts/qa/academic-groups-preview.cjs` and `node scripts/qa/academic-groups-db.cjs` with the same PGlite setup as above. Run `node scripts/qa/academic-groups-ui.mjs` against a local preview on port 3289 with Supabase disabled.

### Subject Management

Apply `migrations/20261215110000_subject_profiles.sql` after teaching groups, followed by `migrations/20261215111000_exam_subject_offerings.sql` after exam datesheets. The profiles live alongside the existing subject names in the school's academic year configuration. Neither migration requires a data backfill.

As the School Admin, open **Academic year → Subjects & learning areas** and add or configure a subject. Give it a unique school-wide code of up to 20 characters. Start with a letter or digit. Codes are uppercased and may contain dots, hyphens and underscores. Select the grades where the school offers it. For each grade choose compulsory or elective, a language option if applicable, and whole percentages for theory and practical that total 100. Multiple subjects can be options for the same language position. Use **Apply to draft**, then **Save changes** to save the year. The grade filter shows available subjects and their rules.

Subjects without settings remain available to all grades, including for electives. **Reset settings** restores that behaviour without deleting the subject. Review affected profiles when removing grades. Update conflicting teacher assignments or group rosters before restricting an offering. The database checks the school's revision and enforces eligibility on group and exam changes. Class, invitation, timetable and marks workflows use the same grade rules. Weightings are configuration only. Saving a profile does not recalculate marks or change published exams.

From the desktop directory run `node scripts/qa/subject-offerings.cjs` and `node scripts/qa/academic-periods-api.cjs`. Run `node scripts/qa/subject-profiles-db.cjs` and `node scripts/qa/exam-subject-offerings-db.cjs` with the local PGlite setup above. Run `node scripts/qa/subject-profiles-ui.mjs` against a local preview on port 3289 with Supabase disabled.

### Board profiles

Apply `migrations/20261215120000_board_profiles.sql` after the academic setup migrations, including academic period locks, staff invitations and the workspace change feed. The migration leaves existing school records unchanged. Schools start with no approved profile.

1. In **School Admin → Academics → Board profiles**, create a profile for CBSE, CISCE or a named State Board. Specify the school’s pass mark, minimum attendance, required language count and any additional rules. Each school validates its own requirements. The profile does not establish board certification.
2. Add up to 12 named assessment templates. Each has a maximum of 1 to 1,000 marks. The theory, practical and internal assessment percentages must be whole numbers that total 100.
3. Save the draft and choose **Submit for approval**. A separate, active Director at the same school reviews the changes in **Academics → Board profiles**. The Director can approve the profile or request changes with a reason. To resubmit a returned profile, edit and save the draft first.
4. Use **Version history** to inspect the approved settings and who submitted and approved them. To restore an earlier version, finish or discard pending changes first. Restoring copies that version into a new draft, which needs approval again. The latest approval stays active during review.

Each workspace has one active profile and at most one pending change. The server checks the school, role and revision on every change. Profile actions are stored as snapshots separately from school setup, with the actor and time. Approval does not alter the school registration, subject settings, attendance, historical marks or reports. When setting marks entry dates, a Director can use an approved template to fill in the title and maximum score. Component percentages are guidance for staff. Marks entry continues to accept one total score per student.

Run `node scripts/qa/board-profiles-api.cjs`, `node scripts/qa/board-profiles-preview.cjs` and `node scripts/qa/board-profiles-db.cjs` using the local PGlite setup above. Run `node scripts/qa/board-profiles-ui.mjs` with Supabase disabled on a local server at port 3289. School Admin and Director previews use independent examples.

### Teacher allocations

Apply `20261215130000_teacher_allocations.sql` after the previous academic setup, transfer and change feed migrations. Then apply `20261215131000_teacher_allocation_schedule.sql` as the migration owner before releasing the app. This installs a minute-by-minute check for school-local date changes using the existing pg_cron extension. Verify the active job with `select jobname, schedule, active from cron.job where jobname='academyos-teacher-allocations'`. The server also refreshes due assignments on access before it uses cached school permissions.

In **School Admin → Academics → Teacher allocations**:

1. Open a class and assign a class teacher or a teacher for a subject offered in that grade. Select an active teacher at the class campus. If the class has no campus, choose one in Classes & rosters. A class has one lead at a time. Different teachers may share a subject.
2. Set the weekly periods and first and last days in this academic year. Both days are included. Use **Change** to adjust duties or hand over to another teacher from today or a future day. **End** takes the first day without access. Cancelling a scheduled replacement leaves the previous teacher’s end date unchanged.
3. **Workload** shows planned weekly periods on a selected date across the school. Count a period only once across class duties and subjects. **History** preserves old and new assignments, including changes from Classes & rosters and invitations.

Existing assignments keep their access and are imported with zero planned periods and no inferred start or end date. Updating one through Teacher allocations creates a dated assignment. A class is flagged when it lacks an active class teacher, has no subject teachers or is missing a compulsory subject teacher. Assignments update roster permissions. They do not reassign existing timetable periods, substitutions, homework or assessed work.

Run `node scripts/qa/teacher-allocations-access.cjs`, `node scripts/qa/teacher-allocations-api.cjs`, `node scripts/qa/teacher-allocations-preview.cjs` and `node scripts/qa/teacher-allocations-db.cjs` with local PGlite. The database test invokes the scheduled function directly. Run `node scripts/qa/teacher-allocations-ui.mjs` with Supabase disabled on a local preview server at port 3292.

### Academic calendar publishing

Apply `migrations/20261215140000_academic_publications.sql` after the teacher allocation migrations and before releasing the app. It records existing school calendars as the first published versions. Older clients can still save grades and subjects, but calendar edits and closures require review. Existing period locks continue to apply.

1. Open **School Admin → Academics → Calendar publishing**. Edit the current calendar or choose **Clone year** to prepare the next one. Review the shifted dates, especially local closures and extra working days. The clone has new period IDs and no locks. Student records and staff assignments stay where they are.
2. Save the private draft. Compare it with the published dates and check missing class and compulsory subject teachers. The check uses existing classes and assignments effective on the later of today and the first day of the proposed year. Staffing gaps are warnings.
3. Send it for review. A separate, active staff account with the **Academics** role opens **Calendar review** to approve the submitted version or request changes with a comment. After a return, edit and save the draft before resubmitting. Only School Admin can publish the approved version. Move scheduled classes off proposed closures before publishing.
4. Check the shared calendar as a family at an affected campus. Published dates are visible according to campus access. Use **History** to check the actor, time, comments and calendar for each version. Coordinators cannot see private saves or discarded drafts.
5. Publishing next year's calendar leaves the current year active. Student rollover fills in the published year name and dates. Applying a rollover requires an exact match, including for existing batches. A school with no enrolled students can use **Start academic year** when the published year begins, provided no pending placements or attendance records conflict. Past calendars remain accessible.

Run `node scripts/qa/academic-publications-api.cjs`, `node scripts/qa/academic-publications-preview.cjs` and `node scripts/qa/academic-publications-db.cjs` locally. The database test uses a disposable PGlite instance. With Supabase disabled and a local preview server running on port 3292, run `node scripts/qa/academic-publications-ui.mjs` in Edge.
