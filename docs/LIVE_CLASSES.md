# Live classes and meetings

Phase 8, built in December 2026. Staff open **Live Classes** in the portal; students join from **Live classes** in the student app. Video and sound go through Cloudflare Realtime, recordings go only to the computer that makes them.

## Go live, in this order

1. Apply the migration `20261230000400_live_meetings.sql` to Supabase. It only adds things.
2. In the Cloudflare dashboard open **Realtime > Serverless SFU** and create an application. Copy its **App ID** and **App Secret**. The secret is shown only then.
3. Optional but recommended: **Realtime > TURN Server > Create**. It gets video through strict office, hostel and mobile networks. Copy its ID and secret; the secret is shown only once.
4. In `client/`, store them as Worker secrets. Each command asks for the value:

   ```sh
   npx wrangler secret put FORGE_REALTIME_APP_ID
   npx wrangler secret put FORGE_REALTIME_APP_SECRET
   npx wrangler secret put FORGE_TURN_KEY_ID        # optional
   npx wrangler secret put FORGE_TURN_KEY_SECRET    # optional
   ```

5. Deploy (`npm run cf:build`, then `npm run cf:deploy`). This also creates the new `MeetingRoom` Durable Object.
6. Build and install a new Android app. Older ones have no camera permission and no class reminders.
7. Hold a short test class with a phone on mobile data.

Until step 4 the page says that video is not switched on; scheduling and inviting already work.

## What it can do

| Kind | Who is seen and heard |
| --- | --- |
| Class | Students see the hosts. Hosts see every student who turns the camera on. Students speak when the host allows it |
| Meeting | Everyone sees and hears everyone: one to one, parents, small groups |
| Broadcast | Only the hosts |

- **Who can come in**: every student of the branch, or only invited ones (students, batches or dance styles). Anyone else who opens the link waits until a host presses **Admit** or **Refuse**. Someone who was removed has to be admitted again. Students need their student app login; there are no guests without one.
- **Alerts**: an invitation, a reminder before the start, "starting now" when the host opens it, and a note when it moves or is cancelled. iPhones and browsers get pop-ups when alerts are on. The Android app reminds from the phone itself, for classes it already knows about; an invitation at the last minute shows up there when the app is next opened, because pop-ups from the server need a Firebase project.
- **In the class**: camera, microphone, screen sharing with sound, chat, raised hands, reactions, spotlight, pin, mute all, permissions per student or for all, lock, inviting more students, a music mode for the host's microphone, end for everyone.
- **Afterwards**: who came, for how long, and who was invited but did not.
- **Roles**: `live.manage` schedules, invites and runs every class; `live.host` runs the classes someone hosts or helps with; `live.record` may record.

Up to 150 people fit in one room, and 25 student pictures on one page.

## The free limit

Cloudflare gives 1,000 GB a month to all of the account, SFU and TURN together, then charges $0.05 per GB (checked 30 December 2026). Only video sent **to** viewers counts.

| Quality | One person watching for an hour | 1,000 GB is about | A 1 hour class with 20 students |
| --- | --- | --- | --- |
| Data saver (360p) | 0.25 GB | 4,000 student hours | 5 GB |
| Standard (720p) | 0.7 GB | 1,400 student hours | 14 GB |
| Full HD (1080p) | 1.15 GB | 870 student hours | 23 GB |

These are upper estimates: small screens and weak connections receive a smaller picture. In a class where students turn cameras on, the hosts receive those as well.

Forge adds up what every app received and **stops at 950 GB**, so that Cloudflare never sends a bill. Set `FORGE_LIVE_MONTHLY_GB` to change that. The count comes from the apps, so compare it with the Cloudflare dashboard in the first month.

## Recording

The person who records first chooses a folder on their own computer (Chrome or Edge). The browser remembers it. The class is drawn into one picture (shared screen, spotlight or host; students only when asked) with everybody's sound, encoded on that computer and written to the folder as an ordinary `.mp4` while the class goes on. Nothing is uploaded. HD takes about 1.2 GB of disk an hour, Full HD 2.1 GB. Everyone sees that the class is recorded.

- The file is saved again from time to time, so a crash loses about the last ten minutes at most.
- Other browsers (Firefox, Safari, phones) cannot write to a chosen folder. There the file is downloaded at the end, so keep those recordings short.
- **Live Classes > Recordings** plays, lists and deletes the files of that folder.
- To let students watch one again, upload it as a course lesson.
- Ask guardians before you record children. Student pictures are off by default for this reason.

## How it works

- `client/worker/meeting-room.mjs`: one Durable Object per class. It holds who is in, who waits and what each person may do. It makes all calls to Cloudflare Realtime, so no app ever sees the secret or another person's track address, and a student who is not admitted gets nothing.
- `client/src/server/features/meetings.ts`: scheduling, invitations, tickets (signed, one minute to connect), attendance. `runMeetings` runs with the two-minute scheduler, sends reminders and closes classes that were left open.
- `client/src/lib/meetings`: `engine.ts` (WebRTC, two connections: up and down, cameras in three sizes), `recorder.ts`, `folder.ts`, `layout.ts`. `client/src/components/meetings` is the room, shared by the portal and the student app.
- The camera and microphone are allowed only on `/live/*` and `/app/*` (`next.config.ts`, `public/_headers`).

## Tests

`meetings.db.test.ts` (invitations, reminders, rights, attendance; needs `FORGE_TEST_DATABASE_URL`), `meeting-room.test.ts` (the Durable Object in the Workers runtime) and `meetings.test.ts` (layout, recording names, reminders). Video itself was tried with several Chromium browsers and a small local stand-in for Cloudflare Realtime.

## Not built

Breakout rooms, whiteboard, polls, captions and transcription, background blur, dialling in by phone, guests without a login, and pop-up invitations in the Android app (needs Firebase).
