# Store Sparks companion (Android)

Three ways to add a spark without opening the app: each opens a small
**native floating panel** over whatever app you're in (text box, category,
tags, Save), which saves through the store's server once the phone is linked
(section 3). The older **web sheet** is still there from the launcher
screen's **Find or edit** button: the PWA's capture form
(`?embed=spark`, `SparkQuickCapture.jsx`) in a *partial Chrome Custom
Tab*, opened by `SparkCaptureActivity.kt`.

| | Where | Toggled from |
|---|---|---|
| **Home-screen widget** | Your home screen, one tap | The widget picker (long-press home screen) |
| **Quick Settings tile** | Two swipes down, from inside any app | The Quick Settings editor |
| **Floating bubble** | Drawn on top of whatever app you're in | Settings → Accessibility |

The app also has a launcher icon (`MainActivity.kt`) with the send queue —
each waiting spark's caption, category, time, attachment upload count and
waiting/sending/failed state, plus a progress bar and retry button — the
shared checkbox task list, the store's special notes, and buttons for the
one-time setup (link phone, accessibility settings, open panel, web sheet,
full app and image utility).

## Shared tasks and special notes

The launcher's **Shared tasks** card is the same checkbox list as the web
app's Home page: add a task with one optional tag, tick it to grey and
strike it out, or delete it. **Special notes** lists notes that are
bookmarked or covered by an Available offline rule. You can create and
delete them there, and tapping one opens `NoteEditorActivity.kt`: a native
note editor with autosaving body text and title editing (which renames the
underlying markdown file). It does not open the web app.

Both cards use the linked-phone bearer key and the server's `/api/tasks` and
`/api/special-notes` routes; the notes remain ordinary markdown files in the
store directory.

## 1. The widget

Long-press your home screen → Widgets → Store Sparks. The resizable widget
(`SparkWidgetProvider.kt`) shows the newest sparks, including ones still in
the phone's send queue, with their category, age, media count and
waiting/sending/failed state. **+** opens the native capture panel, ↻ reads
the store again, and tapping a spark opens the web sheet's Find/edit view.
Its **Tasks** and **Notes** buttons show the shared open-task and
special-note counts and open those sections of the launcher screen.

Android widgets can't hold a text field or run a network request in their
render pass, so the visible rows are a read-through cache. `SparkWidgetSync.kt`
refreshes them from `/api/sparks/recent`, `/api/tasks` and
`/api/special-notes` when the widget is added, every 30 minutes, after a
sync/change in the app, or when ↻ is tapped. Offline it keeps the last good
rows and says so. The server reads both `spark.txt` and the newest
`spark-inbox-*.txt` files for `/api/sparks/recent`, so a just-sent phone
capture appears before the web app has folded it into the main list.

## 2. The Quick Settings tile

Pull down the notification shade twice → pencil/edit icon → drag "Add
spark" into your active tiles. Same idea as the widget, just reachable
from inside any app instead of the home screen. `SparkTileService.kt`.

## Finding and editing sparks, sharing a screenshot

The web sheet (launcher screen → **Find or edit**) has two tabs: **Add** and **Find**.
Find searches existing sparks by their words or category; tap one to
change its text or category, or delete it. While adding, the sparks most
like the line being typed show under the text box. All of this is the
web app (`SparkQuickCapture.jsx`, `SparkFinder.jsx`), so the Kotlin side
needs no changes.

Sharing a screenshot is the installed web app's job, not this companion's:
a Custom Tab cannot be handed a file. Install the site from Chrome
("Install app"), then Share on a screenshot lists **store** and opens the
capture form with the picture attached (`share_target` in the manifest,
`public/share-target-sw.js`).

## Image utility

The launcher screen has **Open image utility**, which opens the site's image
utility at `#/image-utility`. There you can pick an image already in the
store or attached to an image spark, upload one from the phone, or use the
camera; crop a rectangle, apply paper cleanup, draw/erase and add text,
copy text out with OCR, download the result or save it as a captioned image
spark. Android browsers cannot hand the companion's frozen screenshot
straight to that page: press **Screenshot** in the panel and save it as an
image spark first, then pick it under **Store** in the utility.

## 3. The floating bubble and panel

Turn on **Settings → Accessibility → Store Sparks**. The service
(`SparkAccessibilityService.kt`) draws a small bubble over every app. Drag
it anywhere; it settles on the nearer side edge and remembers the spot.
Tap it and a native panel (`SparkPanel.kt`) opens over the app you are in
with the keyboard up: a text box (each line is its own spark), a category
box with your recent categories as chips, **Save** and **Save + new**.
No Chrome and no page load. Type one or more comma-separated tags and tap
**Add tag**. Tap a chip's × to remove it, or select a suggestion from the
tags you've used on this phone. The tags apply to every spark in that save
and travel with it when the phone syncs. The media buttons attach a
picture or a clip, which makes the spark an image or audio spark with
what you typed as its caption. By default files of one kind are grouped
together (pictures and clips together are saved as two sparks); with more
than one file attached, **Save each file as its own spark** keeps them
separate instead:

- **Photo** opens the camera app.
- **Screenshot** freezes a picture of the app underneath, without the panel
  and the bubble, so you can drag the rectangular part to keep; only that
  crop is attached. **Cancel**, Escape or Back attaches nothing; keyboard
  arrows move a box, Shift+arrows resize it and Enter keeps it. Android 11
  or newer, and the bubble's accessibility service must be on; after
  updating from a version without it, turn the service off and on once.
- **File** picks pictures, audio files and videos.
- **Record** records the microphone (asks for the permission the first
  time). It keeps going with the panel closed; **Stop** is in the panel
  and in the notification. Longest clip: 30 minutes.
- **Phone sound** records what the phone is playing (Android 10 or
  newer). Android asks every time. Apps can refuse to be recorded, and
  most music and video streaming apps do: those come out silent. Calls
  are never recorded.
- **Video** opens the camera app in video mode.
- **Record screen** records the screen with the phone's sound as a video
  (Android 10 or newer; `SparkRecordService.kt`'s "screen" mode: H.264
  and AAC in an .mp4). Android asks every time; **Stop** is in the panel
  and in the notification. It stops by itself after 30 minutes or just
  before 200 MB, the most one spark file can be. Apps that refuse to be
  recorded come out black.

They wait on the phone like text does and upload when it is online: each
file goes straight to Drive through a one-time address from
`POST /api/sparks/upload-session`, into `.store/spark-attachments/`.
The site's capture form has the same: Photo and Record camera on a phone,
and on a computer Screenshot, "Record what's playing" and Record screen
(`src/lib/screenCapture.js`). Phone browsers have no way to capture the
screen or its sound, so on a phone those three are in this app only.

**Share** in any other app lists Store Sparks ("New spark") for
pictures, audio, video and text, selected text included
(`SparkShareActivity.kt`): the panel opens over the current app with it
attached or typed in (using the accessibility overlay when on, or
floating directly in the sender's task when off, so the current app stays
open), so you can add a category and tags before saving. The installed site
takes the same four (`public/share-target-sw.js`).

What you type is kept as a draft if you close the panel. Drag the panel by its
top bar to move it; it opens there next time (also from the widget and the
tile). The panel itself is slightly transparent, so the app underneath stays
visible.

The widget and the tile open the same panel in a window of its own
(`SparkPanelActivity.kt`). "Show the floating bubble" on the launcher
screen hides the bubble without turning the service off.

Both the bubble and the panel are accessibility overlays
(`TYPE_ACCESSIBILITY_OVERLAY`), so there is no "draw over other apps"
permission, no foreground service and no notification.
`accessibility_service_config.xml` sets `canRetrieveWindowContent="false"`
and the service handles no accessibility events: it never reads your
screen.

### Linking the phone (once)

The panel can't use Chrome's sign-in, so it saves through the server with
a key. Phone linking needs the web store to use Google Drive or Apps Script
cloud storage; a local-only vault stays in one browser and cannot sync to
the companion. Open the Store Sparks icon → **Link phone**. The web app opens at
`?link=phone`; tap **Link phone** there and it hands the key back through
`storesparks://link`, addressed to this app's package. The key only lands
if it carries the one-time code the app opened the page with, within 10
minutes, and the server address is `https://`. With Google sign-in the
key is the server's encrypted copy of your Google sign-in plus the two
spark file ids; it is useless without the server's `SESSION_SECRET`. With
the Apps Script proxy it is a separate restricted key that can use only
the script's spark, task and special-note phone routes, never the proxy's
master secret. Signing out of the web app cancels it either way (link
again after signing back in).

### Saving

Save writes to a queue on the phone first (`SparkQueue.kt`), then posts it
to `/api/sparks/append`. Queue data and flush progress live in separate
preferences files, so a progress update does not rewrite every queued spark;
media left behind by a crash is deleted after a day. With no connection, or before linking, sparks
wait in the queue; a `JobScheduler` job sends them once the phone is back
online. The launcher screen follows each flush: uploads and appends advance
its progress bar (while files go up, the bar and the panel's top line show the
percentage sent by size), and a failure leaves the spark marked failed-to-send with
the reason until the next retry. The server writes each save as its own new file,
`.store/spark-inbox-*.txt`, never to `spark.txt` itself and never over an
earlier save. The web app adds those files' sparks to your list the next
time it syncs (`useSparks.js`) and removes a file only after the list is
saved, so a save can't be lost between the two. They arrive in the Inbox,
under the category you picked. Exact duplicates are dropped at that point.

## Before building

Check `SPARK_APP_URL` in `SparkConfig.kt` matches where the PWA is
deployed (currently the Vercel site). All entry points read it.

While that site answers that it is down (HTTP 402 or 5xx), the app opens the
GitHub Pages copy (`SPARK_PAGES_URL`) instead. Sparks are sent to the Vercel
server first, then to the address in the repo's `VITE_BACKEND_URL` secret as
it was when the APK was built (run the deploy workflow by hand after changing
it), then to the server the phone was linked to. One link works on both if
they share `SESSION_SECRET`.

## Building

This is a normal, standalone Gradle project — it does not touch the Vite
build and isn't wired into `.github/workflows/deploy.yml`, so adding it
doesn't affect the existing web deploy at all.

You'll need Android Studio (simplest — File → Open → this `android/`
folder, let it sync, Build → Build APK) **or** the command line with a
local Android SDK installed:

```bash
cd android
echo "sdk.dir=/path/to/your/Android/sdk" > local.properties
./gradlew assembleDebug
```

(There's no committed Gradle wrapper jar in this patch — Android Studio
generates one on first open, or run `gradle wrapper` once if you're
CLI-only and have a system Gradle install.)

The output APK lands at `app/build/outputs/apk/debug/app-debug.apk`.

## Installing (personal use — this is the recommended path)

The debug build is signed with Gradle's auto-generated debug keystore,
which is perfectly fine for sideloading onto your own phone — there's no
reason to set up release signing unless you want to share this with
someone else or publish it. Copy `app-debug.apk` to your phone (ADB,
email, Drive, whatever) and open it; you'll need to allow "install unknown
apps" for whichever app you used to open it. Then set up whichever of the
three pieces above you want.

If you do want a real release build later (`./gradlew assembleRelease`),
you'll need to generate a keystore and configure signing in
`app/build.gradle.kts` — not set up here since it's a one-person tool.

## What was and was not verified

Built with Gradle and run on an API 34 emulator against a stub server:
the bubble shows and opens the panel, a spark saved before linking is sent
on linking, categories load as chips, a spark saved while the server was
down is sent by the retry job. Not verified: a real phone (OEM skins vary
most around accessibility services), dragging the bubble, the widget and
tile, the `?link=phone` page handing the key over from Chrome, real Google
Drive.

## Download from the PWA

`.github/workflows/deploy.yml` builds a **debug** APK when a push to `main` changed
`android/` or the workflow file, and on a manual run of the workflow
(best-effort: a failed Android build doesn't block the site) and publishes
it as `store-sparks.apk` beside the site. The Sparks panel shows a "Get the
Android app" link when that file exists. CI signs it with a fixed key
(repo secrets `ANDROID_KEYSTORE_B64` + `ANDROID_KEYSTORE_PASSWORD`, alias
`sparks`), so each new APK installs over the old one with no uninstall. Lose
those secrets and the next install needs one uninstall again. Local builds
fall back to Gradle's debug key. The wrapper is pinned to Gradle 8.9 to
match AGP 8.5.2.
