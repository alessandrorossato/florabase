# Daily use

Once your collection is set up, most of your time in Florabase goes into four everyday tasks:
checking **Today**, recording **Journal** entries, adding **Photos** (and picking a primary photo),
scheduling and completing work in **Schedule**, and moving records between **Locations**.

## Checking Today

Whenever you sign in or click **Today** in the left rail, you get an immediate summary of your
collection:

- **Next work** counts scheduled activities that are **Overdue**, **Due today**, or coming up in the
  **Next 7 days**, and lists the next due items with a link to **Open Schedule**.
- **Recent activity** shows your latest **Journal** entries and collection changes side by side.
- **Record** gives you one-click buttons for **Add Journal entry**, **Record harvest**, **Record
  sowing**, **Take or add cuttings**, **Move plants / groups**, **Complete scheduled work**, and
  **Schedule activity**.
- **To review** highlights active sowings waiting for germination counts, purchased seed lots without
  an order link, and botanical identities you can enrich.

## Record a plant, seeds, or cuttings you just got

Click **+ Record** (in the rail, the phone centre button, Today's **Record** grid, or press `N` —
old bookmarks to `#/quick-add` also open the plant flow) and choose **I got a plant**, **I got
seeds**, or **I got cuttings / plant material**. Each guided flow creates missing species,
suppliers, and orders inline in one atomic save:

1. Type the **Scientific name**. After two letters Florabase suggests the identities you already
   have (**In your collection**) and names from the local WFO index (**WFO · accepted** or
   **synonym**, with the family). Names that WFO leaves unplaced are not offered, because they
   cannot be linked. Use the arrow keys to move through the list; **Enter** picks only the
   highlighted suggestion.
2. Pick a suggestion or keep what you typed. The line under the field says what will happen:
   **Uses your identity …**, **Linked to WFO …**, or **New identity saved as typed, without a
   WFO link**. Typing after picking a WFO name drops the link, so the name and the link
   always match. Without the WFO index you can still save the name as typed.
3. Choose **One plant** or **A group of plants** (with **How many** and, if you estimated it,
   **Approximate count**), then optionally a **Label**, **Location**, **Supplier** (which sets
   **Origin** to **Purchased**), **In the collection since** (today by default) and **Notes**.
4. Click **Add and open** to go to the new record, or **Add and add another** to keep the place,
   supplier, origin and date for the next plant.

Everything is saved together: if anything fails, nothing is created. If the identity already
exists, Florabase reuses it. A picked WFO name links it only when it has no WFO link yet; an
existing link is never replaced. The confirmation says whether the identity is new or existing and
whether it is linked to WFO.

The identity pickers in **New plant or group**, **Create Plant** from a Sowing and **Pot on
seedlings…** also offer **Create identity “…”** for a name that is not in the list yet.

## Field capture and saving for later

Open **Field capture** (`#/field-capture`, or via **+ Record** → **I collected in the wild**) on mobile or desktop to record wild-collected material in one flow:

- **Complete now:** take or choose a photo, choose **Seeds**, **Cutting**, or **Whole plant**, pick or type a species name, review the GPS position, and click **Save field capture**.
- **Save for later:** with at least a photo or a position (no species or material required yet), click **Save for later**. Florabase saves the draft immediately and confirms *"Saved. Complete it later from Field capture → To complete."*
- **To complete:** open **To complete** (`#/field-capture/drafts`) from the badge button at the top of **Field capture** on your phone or computer to review drafts (thumbnail, date, position and accuracy, notes) and choose **Create new item**, **Attach to existing record** (searching by name/label or scanning a QR label in the Android app), or **Discard**. If you saved drafts offline, **To complete** shows how many are waiting to send with a link to **Waiting to send**.
- **Working offline (`Waiting to send`):** if you have no signal (or a save times out), **Field capture** and **Save for later** save your photo, position, date, and form on your device and confirm *"Saved on this device. It will be sent when you're back online."* Open **Waiting to send** (`#/field-capture/outbox`) from **Field capture** (or follow the count badge in **Record**, or the **waiting** button next to **Search** on a phone and under **Settings** on a computer) to check status, tap **Send now** / **Retry**, **Edit** entries that need attention, or **Discard** them. Unsent entries stay on your device across app restarts and are tied to your server and account (signing out or switching servers warns you with the count rather than deleting them). **Privacy note:** while a photo is waiting on your device, it still contains its original GPS metadata until your server receives it and strips location tags on upload. In the browser PWA, an already-open tab works offline, while reloading or cold-starting without signal shows the offline page (your queued entries stay safe until you reopen online); cold-starting with no signal requires the Android app. Signing out is unavailable while the app is offline; reconnect first. If an entry's record already reached your server and only its photo is waiting, **Edit** shows only the photo, which you can replace or remove.
- **Reading without a connection:** if the server cannot be reached, the Android app shows your whole collection, with small photos, and opens with no signal at all. In a browser, Today, your lists and the pages you have already opened stay readable while Florabase is open. A notice says how old the copy is.
- **Recording without a connection:** alongside **Field capture** and **Save for later**, the table below lists the additional actions you can record offline. Florabase confirms *"Saved on this device"*, marks the entry **Waiting to send**, and sends it automatically once you reconnect. Moves, sowings, and germination counts require a server version that supports them; on an older server Florabase does not offer them offline. Editing or deleting already sent records (including correcting or deleting an already-sent germination count), and any other operation not covered above or in the table below, requires a connection.

  | Offline operation | What you see on the phone | When the server updates | Conflicts and limits |
  | --- | --- | --- | --- |
  | **Journal entry or care** (plant, group, or location) | Listed with **Waiting to send**. | Automatically sent once on reconnect. | If the target record was deleted meanwhile, the entry stays in **Waiting to send** with recovery options. |
  | **Complete a scheduled activity** | Marked **Waiting to send**. | Automatically sent once on reconnect. | If somebody already completed or changed the activity, it stays in **Waiting to send** and explains what you can do. |
  | **Move plants or other items** | Shown as **Waiting to send**. | Automatically sent once on reconnect (requires supporting server). | Stays in **Waiting to send** if the record or destination changed; review or discard there. |
  | **New sowing** | Appears at the top of **Sowings** as **Waiting to send**. | Automatically sent once on reconnect (requires supporting server). | **No record page yet:** until it is sent, you cannot print its label, add journal entries, or count germinated seeds (use **Edit** in **Waiting to send** to correct it). Seed lot quantity is **not** decremented automatically — update the seed lot when connected. |
  | **Germination count** (**Germination** → **Add observation**) | Listed on the sowing as **Waiting to send**; totals stay unchanged until sent. | Automatically sent once on reconnect (requires supporting server). | If the server already has a count for that day, Florabase never merges silently: it shows both numbers so you choose **Add together** or **Keep the server's number**. Counts exceeding seeds sown or dated before the sowing stay in **Waiting to send** for **Edit**. |
- **Photo size:** by default Florabase reduces photos on your phone or browser to 2560 px on the longest side before saving them, so they upload faster and use less space while waiting offline. Change it in **Settings** → **Photo storage** (Original, Large 4096 px, Standard 2560 px, Small 1600 px). The choice applies only to that device and browser. A reduced photo no longer contains location tags; choose **Original** to keep the photo exactly as taken.
- **Older servers in the Android app:** if your Android app is connected to an older self-hosted Florabase server that does not support Field capture (or saved drafts) yet, the app hides the unavailable options and shows an update-server notice if opened via shortcut or link; updating your server enables them automatically next time you return to the app.

## Recording Journal entries on a Plant or Plant group

The **Journal** records observations and care events on an individual **Plant** or a **Plant group**.

### Open the Journal and choose when it happened

1. Open a **Plant** or **Plant group** from **Collection** → **Plants** (note that **Collection** →
   **Plants** lists your specimens and groups; see **Filters** to narrow the view).
2. On the record's detail page, select the **Journal** tab.
3. Click **Add entry** (or **Add the first entry** if the journal is empty).
   > **Shortcut:** You can also click **Record** in the left rail (or on **Today**) and choose **Add Journal entry** to pick a **Plant** or **Plant group** and open its **Add entry** dialog from
   > anywhere.
4. Select an **Entry type**:
   - `Observation`, `Movement`, `Repotting`, `Flowering`, `Fruiting`, `Pruning`, `Treatment`,
     `Harvest`, `Transfer`, `Death`, `Loss`, `Discarded`, `Measurement` (for an individual
     **Plant**), or `Other`.
5. Under **When did it happen?**, choose one of the three date options:
   - **Today** (shown with today's `YYYY-MM-DD` date) — preselected by default every time you open
     **Add entry**. If the event happened today, you do not need to touch the date controls at all.
     <!-- TODO(DOC-04 verify): OccurrenceDateChoice builds the Today option label dynamically as `Today, ${today}` (`frontend/src/events/OccurrenceDateChoice.tsx:52`). -->
   - **Another date** — select this to record an event from the past (or a specific date). An
     **Occurrence date** box appears where you can choose **Precision** as `Complete date`
     (**Year**, **Month**, **Day**), `Year and month` (**Year**, **Month**), or `Year` (**Year**).
   - **Date unknown** — select this when you know something happened (for example, the plant was
     repotted or flowered before you started keeping records) but do not know when. (Note:
     `Measurement` entries require a date of at least a year or month, so **Date unknown** is
     disabled for `Measurement`.)
6. Fill in **Notes** (plus any fields specific to that entry type, such as **Destination Location**
   for `Movement`, **Height** **Value** and **Unit** for `Measurement`, or **Phenological stage**
   for `Observation`, `Flowering`, and `Fruiting`).
7. Click **Add entry**.

<!-- TODO(DOC-04 screenshot): Add entry dialog on a Plant Journal tab, highlight Entry type, When did it happen radio buttons with Today preselected, Another date, and Date unknown -->

Try recording three entries in a row on the same plant or group:

1. An `Observation` keeping **Today** preselected.
2. A `Repotting` or `Flowering` entry choosing **Another date** (with a complete or partial date).
3. An `Observation` or `Pruning` entry choosing **Date unknown**.

All three appear in the record's **Journal** tab (and in **Activity** → **Journal** across your
whole collection), clearly showing each entry's exact, partial, or unknown date.

### Read the Journal for one botanical identity

Open a botanical identity and choose **Journal**. Search all recorded entries for its plants and
groups, or filter by dates, activity type, subject type and individual subject. The count covers
all matching entries across pages. Choose **Oldest first** to reverse the order. Partial dates
match a range when their recorded period overlaps it. **Reset filters** restores the full list.

Open a record from an entry and use **Back** to return to the same filters, page and reading
position. **View all Sowings** includes germination records. **View all Harvests** stays within
the identity. **View Schedule (all identities)** opens the collection-wide schedule.

### Read and act on the Journal across your collection

Open **Activity** → **Journal** to read your entries day by day, newest first. Your note is the main
text; the type of entry and the plant are on the line below, and the photo is on the right. Choose
**Everything** instead of **Diary** to also see sowings, germination counts, harvests, moves and other
changes.

- **Quick line:** use **What happened today?** at the top (**Note**, **Watered**, **Fertilized**,
  **Repotted**, **Photo**) to jump straight into recording with the kind already chosen.
- **Dates, search, and filters:** narrow either **Diary** or **Everything** with **Dates** (**All
  dates**, **This month**, **Last 3 months**, **This year**, or **Choose dates**), search for a word
  in your notes or a plant's name, and use **Filters** for entry or item types.
- **Same care in one row:** watering, feeding, pruning, treatment, or repotting logged for multiple
  plants on the same day (with the same note and no entry photo) groups into one row such as
  *"Watered 4 plants"* with links to each plant (the first six plus **Show all**). Open the group to
  work on individual entries, or choose **Undo bulk care** from the group's menu when all entries
  came from one bulk care action.
- **Entry actions:** open the `…` menu on an entry to **Edit entry**, **Plan a follow-up** in
  **Schedule**, **Open** the owning record, or **Delete entry** (when online and permitted for that
  entry).

## Photos and choosing a primary photo

You can attach photos both to individual **Journal** entries (to document how a plant looked on a
particular day) and directly to a record's **Photos** tab (where you can choose its **Primary**
photo).

### Upload a photo to a Journal entry

1. On a **Plant** or **Plant group** detail page, open the **Journal** tab.
2. Find the Journal entry you want to illustrate and click **Photos** on that entry's row.
3. In the entry's photos dialog, click **Add new media**.
4. Under **Image file**, choose a JPEG, PNG, or WebP image from your device.
5. Optionally enter a **Caption** and **Attribution (shared media)**.
6. Click **Save**.

The photo is now attached to that Journal entry (and also appears in the plant's **Photos** tab so
you can see all photos of that plant in one place).

### Upload photos to a record and set the primary photo

Every **Plant**, **Plant group**, **Seed lot**, **Harvest**, **Cuttings** record, and **Supplier**
can hold photos, and you can pick one photo as the record's **Primary** image (shown on its overview
header and directory card):

1. Open the record (for example, your **Plant** or **Plant group**) and select the **Photos** tab.
2. If you want to upload another image directly to the record, click **Add media** (or **Add new
   media**), choose an **Image file** (JPEG, PNG, or WebP, up to 25 MiB) — or tap **Take photo** on
   a phone or in the Android app to open your camera directly — add an optional **Caption**, and
   click **Save**. (You can also click **Link existing** / **Link existing media** to attach an
   image that is already in your Florabase media library.)
3. To make a photo the record's main image, open the `⋯` (`Actions for` photo) menu on that
   photo card (or find the action buttons on the card) and click **Set as primary**.

The photo card displays a **Primary** badge, and the image immediately appears at the top of the
record's detail page. You can switch the primary photo to another image at any time by clicking
**Set as primary** on the other photo, or clear it with **Remove primary**.

#### Share a photo from Android Gallery (Android app)

In the Florabase Android app, you can also start from your phone's Gallery or Photos app:

1. Open a JPEG, PNG, or WebP photo in Android Gallery, tap **Share**, and choose **Florabase**.
   (If you are signed out, Florabase holds the photo until you sign in.)
2. In the **Add shared photo** sheet, find the record by searching or tapping **Scan label** to
   scan its Florabase QR label.
3. Add an optional **Caption** and tap **Save photo**. Florabase never uploads a shared photo until
   you confirm.

<!-- TODO(DOC-04 screenshot): Plant Photos tab with uploaded photos, highlight Primary badge and Set as primary action in the photo card menu -->

### Give a botanical identity a cover image

A **Botanical identity** has one cover image, its representative picture. The
photos of your seed lots, sowings, plants, groups and harvests stay with those records; the
**Photos** tab lists them under **Collection record photos** with a link to each record.

1. Open the botanical identity and select the **Photos** tab.
2. Click **Set cover image** (or **Change cover** if it already has one).
3. In the **Set identity cover** dialog, choose where the image comes from:
   - **Upload local image**: choose an **Image file** (JPEG, PNG, or WebP; maximum 25 MiB).
   - **Use external image**: paste the **Image URL** (the image itself) and the **Source/page URL**
     (the page where you found it). Florabase downloads and stores a protected local copy
     automatically while keeping the source URL recorded. If the image cannot be downloaded, nothing is
     saved: the dialog says why and stays open, so you can correct the address.
4. Click **Save cover**.

To replace the image later, click **Change cover**; to drop it, click **Remove cover**. Removing a
cover keeps the image in the shared media library. If an external cover has no local copy yet, a
placeholder is shown and the **Photos** tab offers **Save local copy**.

<!-- TODO(DOC-04 screenshot): Botanical identity Media tab with a cover image, highlight Change cover and Collection record photos -->

### Browse the shared media library

**Explore** → **Media** lists every image in your Florabase, whether it was uploaded or is an
external reference. Photos are shown whole, under the month you added them. Point at a photo to see
its name, and click **Show more** at the bottom for older ones. A globe marks an image that is not
stored in your Florabase.

- Use **Search media** to find an image by title, file name or attribution, and **Filters** to
  narrow by **Source** (`Local images` or `External references`), **Record links** (`Linked media`
  or `Unlinked media`) or **Target** (the kind of record it is attached to).
- Click **Add new media** to add an image to the library: under **Media source** choose `Local
  image` (then pick an **Image file**) or `External reference` (then fill in **Image URL** and
  **Source page URL** — Florabase downloads and stores a protected local copy automatically), add an
  optional **Title**, and click **Save media**.
- Click an image to preview it, then click **Open media details** to see its details page. There
  you can click **Link to another record** to attach the same image to another record, **Set as
  primary** for one of its linked records, or, once nothing uses it any more, **Delete media
  asset**.

### Fix a mistaken record

If you added a **Plant**, **Plant group**, **Seed lot**, **Sowing**, or **Cutting lot** by mistake,
use **Delete permanently**:

1. Open the record's detail page.
2. Open the **Actions** menu in the header and choose **Delete permanently** (last, after the
   separator).
3. Confirm in the dialog. Florabase permanently deletes the record and returns you to its list.

If other records depend on it, the dialog first shows everything the delete would remove: the
records below it (with links), their journal entries, moves, harvests and other history, photo files
used nowhere else, what is only updated (for example, a cross whose pollen parent becomes unknown,
or harvest stock that is given back), and acquisitions that are kept with no records left. To go
ahead, type the record's name shown in the dialog and click **Delete permanently**. If something
changed meanwhile, Florabase asks you to **Refresh preview** first. At most 100 records can be
deleted at once.

Deleting cannot be undone. For a record created by a reversible propagation or conversion
operation, **Reverse / Undo** on that operation is usually better because it gives back what the
operation used; to retire a record but keep its history, update its **Lifecycle status** (for
example, `Discarded` or `Dead`).

## Scheduling, routines, and completing activities

Use **Schedule** (`Activity` → **Schedule**) to plan upcoming care tasks and reminders, and
**Routines** (`Activity` → **Routines**) to manage recurring care rhythms.

### Plan an activity or routine

1. Open **Activity** → **Schedule** in the left rail (or click **Schedule activity** on **Today**, or
   on a record's **Overview** tab).
2. Click **+ Plan** (or **+ New routine** on **Activity** → **Routines**).
3. In the **Plan an activity** dialog:
   - **What**: choose an activity chip (`Water`, `Fertilize`, `Repot`, `Prune`, `Treat`, `Move`,
     `Inspect`, `Check germination`, `Check rooting`, `Harvest`, or `General follow-up`).
   - **For**: keep **Whole collection** or click **Change** to search across all plants, groups,
     locations, sowings, cuttings, seed lots, and botanical identities in one box.
   - **When**: pick a date or tap **Today**, **Tomorrow**, or **In a week**.
   - **Repeat**: leave on **Once** or switch to **Repeats** to set an interval (days, weeks, months,
     or years), whether it counts from the day you do it or the planned schedule, optional active
     months (**All year**, your **Growing season** from Settings, or chosen months), and an
     optional end date. A preview line shows the next dates as you edit.
   - **Notes** and optional **Title** (leave title blank to use the activity kind's name).
4. Click **Save activity**.

### Quick Done, Undo, Postpone, and Routines

- **One-tap Done:** click the round check button on any planned row to mark it done for today.
  Care and inspection activities automatically add the matching Journal entry (including watering,
  feeding, pruning, and treatment for individual plants, groups, or all current plants in a
  **Location**). You can change this default and your **Growing season** months under **Settings**
  → **Recording defaults** → **Activity**.
- **Undo:** right after tapping Done (or inside a completed activity's details), click **Undo** to
  reopen the activity and remove the auto-created Journal entry and next occurrence. Florabase
  refuses Undo with a clear reason if the entry was edited, has photos, or the next activity was
  already changed.
- **Done on another day:** open the row's **⋯** menu and choose **Done on another day…**.
- **Change details:** the message shown after Done also offers **Change details**, to correct the day,
  the notes, or what goes to Journal without undoing first.
- **Postpone and Skip:** click the clock button on a row to postpone to **Tomorrow**, **In 3 days**,
  **Next week**, or **Pick a date…** (or **Skip this time** for a routine). For late items, click
  **Postpone all…** in the **Late** group header to move them together without changing routine
  rhythms.
- **Month view:** switch between **Agenda** and **Month** in the toolbar. Expected future dates of
  routines appear dashed in the week strip and month grid; clicking one opens its routine.
- **Routines (`Activity` → `Routines`):** group your recurring care by **Activity** or by **Place**,
  see last done and next due dates, **Pause** or **Resume** a routine, **Stop repeating** (keeping
  or cancelling the next planned item), or open **Show history**.

> **Tip:** Without a connection, tapping Done queues the completion as usual and notes that the next
> routine date appears after synchronising. **Routines** stays readable offline.

## Locations and moving records

When you rearrange shelves, move seedlings out to a cold frame, or reorganize seed packets, you
record a **Move**: one record from its own page, or up to 100 active records in one step. Every move
is dated and kept in the record's **Moves** history.

### Create a Location (if you do not have one yet)

1. In the left rail, open **Collection** → **Locations**, then click **New location**.
2. In the **New location** dialog (**Create a location**):
   - Enter a **Name** (required), for example `Greenhouse Bench 1` or `Cold Frame`.
   - Choose a **Parent location** (or keep `No parent (root location)`).
   - Under **Used for**, keep the checkboxes ticked for the record types that can live at this
     location (`Plants`, `Sowings`, `Seed lots`, `Stored material`, `Vegetative lots`,
     `Rooting attempts`). By default, all six are ticked for a new location.
   - Click **Create location**.

### Move one record

1. Open the record (a Plant, Plant group, Seed lot, Sowing, Stored material or Cuttings lot) and
   click **Move…** in its actions (for Stored material, open the row's **⋯** menu).
2. In **Move to location**, choose the **Target Location**. **When did it happen?** starts on
   **Today**; choose **Another date** for an earlier move (a month or a year is enough if you are
   unsure). A move cannot be left undated.
3. Optionally type a **Reason**, for example `Moved for winter`.
4. Click **Preview move**, then **Apply move (1)**, check the result and click **Done**.

The record's **Overview** lists its **Moves**: the date, from → to and the reason. For Plants and
Plant groups this is every `Movement` entry in the Journal. For other records, moves made before
your server was updated to this version are not in the list; it says from which day moves are
recorded.

In a record's **Edit** form the location is shown read-only with a **Move…** button. If the
location was simply entered wrong, open **Correct location without history**: the location is
overwritten and no move is recorded. Changing it any other way records a move dated today with the
reason `Edited`.

### Move records in bulk

Bulk move is available in **Collection** → **Seeds**, **Sowings**, **Plants** (covering both
individual plants and plant groups), **Cuttings** → **Material lots**, and **Harvests** → **Stored
material**.

1. Open the directory for the records you want to move — for example, **Collection** → **Plants**
   (or **Collection** → **Seeds**).
2. In the directory results bar above the list, click **Select records**.
3. Tick the checkbox on each active record you want to move (or click **Select visible** to select
   every eligible active record currently shown).
4. Open the **Actions ▾** menu in the selection bar and click **Move to location**.
5. In the **Move to location** dialog:
   - Under **Target Location**, choose the destination location (only active locations that have the
     matching **Used for** scope enabled are offered).
   - **When did it happen?** starts on **Today**; choose **Another date** for an earlier move.
   - Optionally type a **Reason**.
   - Click **Preview move**.
6. Review the preview table:
   - Florabase shows how many records **Will move** and whether any are **Already at this
     Location**.
7. Click **Apply move (N)** to confirm (N is the number of records that will move), check the
   per-record result and click **Done**.

Every moved record now shows the new **Location** on its overview and directory card, and the move
appears in its **Moves** history with the date and reason you chose. For **Plants** and **Plant
groups** the move is also a `Movement` entry in the **Journal**.

<!-- TODO(DOC-04 screenshot): Move to location dialog at Preview move step, highlight Target Location, Will move summary, and Apply move button -->

Next, continue to **[Harvest and seed saving](harvest-and-seed-saving.md)** to learn how to harvest
from a plant or group, store seeds, convert them into a new seed lot, and trace the full lineage.
