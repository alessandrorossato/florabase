# Finding things and printing labels

As your collection grows, Florabase gives you three fast ways to find records — global search and
filters, **Saved views**, and the **Search and commands** palette — plus printable physical labels
with QR codes that open straight to the matching record.

## 1. Global search and filters

### Search across your whole collection on Today

At the top of **Today**, the search bar searches across all of your records at once (**Botanical
identities**, **Seed lots**, **Sowings**, **Plants**, **Plant groups**, **Locations**, **Suppliers**,
**Geographic places**, **Provenance sites**, and **Journal** events):

1. Open **Today** in the left rail.
2. Type a scientific name, cultivar, common name, record label, supplier, or note into **Search your
   collection…**.
3. Matching records appear immediately below the toolbar, grouped with clear record-type badges.
   Click any result to open its detail page.
4. To narrow results by structured criteria (with or without a search word):
   - Click **Filters** next to the search box.
   - Choose one or more filters: **Record type**, **Botanical identity**, **Supplier**,
     **Collection location**, **Geographic provenance place**, **Provenance site**, **Lifecycle**,
     **Event kind**, or **Year**.
   - Click **Done**.
5. Active filters appear as removable chips below the toolbar. Click a chip's remove button or click
   **Reset** (in the **Filters** drawer) to clear all filters and return to the normal **Today**
   overview.

<!-- TODO(DOC-04 screenshot): Today screen with active search query and Filters drawer or active filter chips, highlight Search your collection, Filters button, and matching results -->

### Search within any directory

Every directory (**Seeds**, **Sowings**, **Cuttings**, **Plants**, **Harvests**, **Locations**,
**Journal**, **History**, **Schedule**, **Botanical identities**, **Suppliers**, **Orders**, and
**Geography**) has its own search box and **Filters** button at the top of the page.

By default, collection directories show your **Active** records first so historical or reversed
records do not clutter daily work. To inspect historical records in a directory, open **Filters** and
change **Lifecycle** (or **State**) to `All` or to the specific historical state you want.

### Sort Seeds, Sowings and Plants

The **Seeds**, **Sowings** and **Plants** directories have a sort list in the toolbar (it shows `Default order`
until you change it; screen readers announce it as **Sort by**). Choose `Default order`, `Name A–Z`, `Name Z–A`, or newest or oldest first by the record's
main date:

- **Seeds**: `Newest acquisition or harvest date first` / `Oldest acquisition or harvest date first`.
- **Sowings**: `Newest sowing date first` / `Oldest sowing date first`.
- **Plants**: `Newest collection-entry date first` / `Oldest collection-entry date first`.
  <!-- TODO(DOC-04 verify): DirectorySortSelect builds the date options dynamically as `Newest ${dateLabel} first` / `Oldest ${dateLabel} first` (`frontend/src/components/DirectorySort.tsx:31-32`), with `dateLabel` set in `SeedLotScreen.tsx`, `SowingScreen.tsx` and `PlantScreen.tsx`. -->

Records without a date always come last. The order is applied before the list is split into pages,
so it stays the same as you move between pages, and it is kept when you save the view as a
**Saved view**.

### Jump anywhere with Search and commands

From any screen in Florabase, click **Search** in the left rail (or press `Ctrl K` / `⌘K`, or press
`/` when not typing in a text field) to open **Search and commands**:

- Type into **Search records, sections and actions** to jump directly to a record, switch to a
  workspace section, open a saved view, or trigger a creation action (such as **New seed lot** or
  **New plant**).

## 2. Save and reopen custom views (Saved views)

When you often need the same search or combination of filters, save it as a **view**. Your views
appear in a row above the list they belong to.

### Save a view

1. Open a list (such as **Collection** → **Plants**) or search on **Today**, then type a search or
   apply one or more **Filters**.
2. Click **Save as view**, above the results.
3. Enter a **View name** (for example, `Tomatoes in Greenhouse`) and click **Save as view**.

<!-- TODO(DOC-04 screenshot): Plants with the row of views above the list, one view in use, and the View actions menu open -->

### Open a view

- **Above the list**: click the name of the view. The first entry, such as **Active plants**, brings
  you back to the list without filters.
- **From any page**: press `Ctrl K` / `⌘K`, type the view's name and select it.

### Change or delete a view

Open the view, then use the **⋯** button at the end of the row:

- **Rename** changes its name.
- **Update with current filters** appears after you change the filters, and saves them in the view.
- **Delete** removes the view. Your plants, seeds and other items are not changed.
- **Manage views** lists all the views of that page.

## 3. Prepare and print physical labels

Florabase can print pot stakes, packet labels and storage tags with QR codes for any **Seed lot**,
**Plant**, **Plant group**, or **Stored material** item.

### Configure your QR destination (one-time setup)

Before printing QR labels for the first time, tell Florabase the web address (origin) that your phone
or browser uses to reach your Florabase instance:

1. In the left rail, open **Settings** → **QR destination** (on a phone, tap **Account and settings**
   at the top right, then **QR destination**).
2. Click **Edit QR destination**.
3. In the **QR destination** dialog, enter your installation's address in **Public / QR base URL**
   (for example, `https://flora.example.org` or `http://florabase.local:8080` — use the `http://` or
   `https://` origin without a trailing path).
4. Click **Save**.

### Add records to a label batch and inspect Print preview

You can open a single record directly in the label preview by clicking the `⋯` menu (or header
actions) on a **Seed lot**, **Plant**, **Plant group**, or **Stored material** row and clicking
**Print label**, or you can build a multi-label batch in **Collection** → **Print labels**:

1. Open **Collection** → **Print labels**, or **Print labels** at the top of **+ Record**.
2. Choose a **Label size**:
   - **Small** (compact tag showing the QR code, title, scientific name, and record code)
   - **Medium** (adds source/origin and date)
   - **Large** (adds botanical common name and current location)
   - Optionally click **Set as default** to remember your preferred size on this browser.
3. Under **Add material**:
   - Select **Record type** (`Seed lot`, `Plant`, `Plant group`, or `Stored material`).
   - Pick the item in **Record**.
   - Click **Add record**.
4. In the **Selected material** list, adjust **Copies** (`1` to `50`) for each row or click
   **Remove** if you added a row by mistake.
5. Scroll down to **Print preview**:
   - Verify the rendered label cards and QR codes. Every card displays the exact fields that will be
     printed at your chosen size.
6. When ready to print on paper or label stock, click **Print** in the top right (and in your
   browser's print dialog, keep scale at `100%` and disable headers and footers for best alignment).

<!-- TODO(DOC-04 screenshot): Print labels screen showing QR destination configured, Label size options, Selected material, and Print preview with QR codes -->

### Show a QR code on screen

To open a record on your phone without printing, click the QR button beside **Actions** on a seed lot,
plant or plant group, or choose **Show QR code** in the menu (for stored material, in its `⋯` menu).
Then scan the code from the screen as described below.

## 4. Look up a record from a label QR code

When you scan a printed Florabase QR label with your phone's camera app, it opens the label's link
(your QR base URL followed by `#/plants/<id>`, `#/plant-groups/<id>`, `#/seeds/<id>` or
`#/harvests/<id>?inventory=<id>`), which takes you straight to that **Plant**, **Plant group**,
**Seed lot**, or **Stored material** detail page (asking you to sign in first if you are not signed
in yet).

You can also look up any label directly inside Florabase, in the browser or in the Android app:

1. Click **Record** in the left rail (or in the bottom bar on a phone).
2. In the **Record** sheet, find the **Open a label** section:
   - Paste or type the label's full link into **Label link** and click **Open**. A USB barcode
     scanner that types into the field works too.
   - In a browser on a device with a camera and built-in barcode support, click **Scan with
     camera** and point the camera at the QR code on the label.
   - In the **Android app**, tap **Scan label**. The first time, Android asks for camera access;
     Florabase asks only when you tap Scan. Point the camera at the label (use **Torch on** in a
     dark greenhouse) or tap **Cancel**.
3. Florabase opens the matching record's detail page immediately. A code that is not a Florabase
   label shows *"That code is not a Florabase label"* and opens nothing.

### Working along a bench in the Android app

After a scan the app opens the record and shows **Label scanned** with the record's quick actions:

| Record | Quick actions |
|---|---|
| Plant, Plant group | Add Journal entry · Print label · Move… · Take photo |
| Seed lot | Print label · Move… · Take photo |
| Stored material | Move… · Take photo (on the harvest) |

**Move…** opens the same dated **Move to location** dialog as the record page; after **Done** the
sheet closes on the record. **Take photo** opens your camera directly, lets you add an optional
caption, and attaches the photo to the scanned record without leaving the bench workflow (with
**Retry photo** if the upload fails, and **Scan next label** right below once saved). Every sheet
also has **Scan next label**. After you save a Journal entry, the **Scan next label**
bar stays at the bottom of the record so one tap reads the next label; tap **Done** to finish. A
label from another Florabase server, or for a record that was deleted, shows *"This label does not
match a record on <your server>"*.

You can also long-press the Florabase icon on your home screen and choose **Scan label** to open
the app straight into the scanner, or **Field capture** to open Field capture with a focused
**Take photo** button right at the top (if you are signed out, either action runs right after you
sign in).

If you declined camera access permanently, the app shows **Open Android settings**: there, under
**Permissions → Camera**, choose **Allow only while using the app**, then come back and scan again.
The camera image is read on the phone only: no picture is saved or sent anywhere.

<!-- TODO(DOC-04 screenshot): Record sheet open, highlight Open a label section with Label link input, Open button, and Scan with camera -->

Next, continue to **[Your data: CSV import and export](your-data.md)** to learn how to export your
collection to CSV spreadsheets, preview CSV imports, and find backup and upgrade instructions.
