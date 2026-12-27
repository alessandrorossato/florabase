# Florabase User Guide

Welcome to Florabase. This guide shows you how to record, follow, and care for a living plant
collection from day to day.

## Who this guide is for

This guide is written for home growers, seed savers, and small-collection keepers who already have
a running Florabase instance.

You do not need any programming, server, or database knowledge to use Florabase or follow this
guide. If Florabase is not installed yet, or if you need server administration instructions
(such as backups, upgrades, or resetting a forgotten owner password on the server), see the
[Installation and operations guide](../operate/installation.md).

## Signing in

When you open your Florabase web address in a browser, the sign-in screen appears:

1. Enter your **Login name**.
2. Enter your **Password**.
3. Click **Sign in**.

<!-- TODO(DOC-04 screenshot): Sign-in screen, empty form, highlight Login name, Password and Sign in button -->

Once signed in, Florabase opens on **Today**. Your session stays active in the browser until you
open **Account** in the left rail (or tap the person button at the top right on a phone) and click
**Sign out**.

## How the app is laid out

Florabase uses a workspace layout called the **Workbench**:

- **Workspace rail (left side on desktop, bottom bar on phones and compact screens)**: switches
  between the main areas of the app. Choosing **Collection**, **Activity** or **Explore** opens its
  **Overview** page, with one tile per section, counts and first actions. On a phone or tablet the
  tiles come first and the totals below them:
  - **Today** — your daily overview, global collection search, planned work due soon, recent
    activity, and review prompts.
  - **Collection** — your physical material, where it is kept and where it came from:
    - **Seeds** (seed lots)
    - **Sowings**
    - **Cuttings** (vegetative material lots and rooting attempts)
    - **Plants** (open **Plant groups** from the Plants page)
    - **Harvests** (open **Stored material** from the Harvests page)
    - **Locations** (your shelves, benches, beds, and storage boxes)
    - **Print labels** (printable plant and seed labels with QR codes)
    - **Suppliers**
    - **Orders**
    - **Acquisitions** (accession numbers and ITF2 provenance)
    - **Spending** (what you spent, for all time or one year)
  - **Activity** — dated observations and planned work across your collection:
    - **Journal** (your diary of observations, repotting, flowering, measurements and other
      entries, or everything recorded across the collection)
    - **Schedule** and **Calendar** (planned activities and reminders)
  - **Explore** — botanical knowledge, ancestry, media, and maps across your collection:
    - **Botanical identities** (species, subspecies, varieties, and cultivars)
    - **Taxonomy**
    - **Lineage** (material ancestry from seed or cutting to descendant records)
    - **Media** (shared photos and illustrations)
    - **Geography** (open it for **Places**, **Provenance sites** and the three maps: **Collection
      origins**, **Species distribution** and **Native ranges**; a switch beside the title moves
      between the maps and keeps the chosen species, the place and the zoom, and the **Map style**
      control lets you choose between **Plain**, **Relief** (default, offline), and optional
      regional **Satellite** imagery from NASA)
  - **Settings** — personal and collection tools (in the left rail on desktop, or on a
    phone the person button at the top right, then **All settings**):
    - **Account** (password, connected devices, API tokens and, in the Android app, reminders)
    - **Appearance** (colour palette, and light, dark, or system)
    - **Photo storage** (photo size when you take or add photos, and how photos are kept)
    - **Recording defaults** (default currency of new orders, and the accession number template)
    - **QR destination** (the address your printed QR codes open)
    - **Import / Export** (CSV export and guided CSV import)
    - **Data sources** (external botanical references and automatic sources)
    - **Help** and **About**

    Each setting says where it applies: **This browser**, **This device** (Android app), **This
    server** (everyone who uses it), or **Your account**.
- **Account** (`You and this app`, just above **Settings** in the rail on a computer or tablet, or
  the person button at the top right on a phone): who is signed in, whether the app is connected,
  what waits to be sent, light or dark **Appearance**, reminders in the Android app, **All
  settings**, **Help** and **Sign out**. On a phone, a number on the button counts entries waiting
  to be sent and a small sign on it means there is no connection; on a computer or tablet the
  connection indicator sits below **Settings** in the rail.
- **Side panel**: beside the rail on inner pages (not on **Today**, **Record**, **Account**,
  record detail pages, or workspace **Overview** pages). Use the **Hide panel** button beside the
  workspace name to close it and **Show panel** in the rail to open it again; on a tablet it starts
  closed.
- **Quick actions in the rail and panel**:
  - **+ Record** (in the rail on desktop, the bottom bar centre button on mobile, or press `N`):
    opens **What do you want to record?** (`#/record`), the single entry point for new material
    (seeds, plants, cuttings, wild field capture), propagation (sowing, cuttings, harvest, cross),
    care and observations, moves, adding a species, suppliers/orders, and opening a printed QR
    label.
  - **Search** (in the rail, or press `Ctrl K` / `⌘K` or `/`): opens **Search and commands** so you
    can jump straight to any item, section, saved view, or **+ Record** choice.
- **Fields that point to your own records** (such as **Botanical identity**, **Supplier**,
  **SeedLot**, **Current location** or **Geographic place**) are searchable lists: click the field
  and start typing to narrow the list, use the arrow keys and Enter to pick an entry, or press
  Escape to close the list. Short fixed choices (such as **Kind** or **Precision**) stay ordinary
  drop-down lists.

<!-- TODO(DOC-04 screenshot): Workbench on Today, desktop layout, highlight left workspace rail, Record button, and Search -->

## Reading order

If you are opening a fresh Florabase instance for the first time, read the first three pages in
order. After that, you can jump to whichever task you need.

1. **[Core concepts](concepts.md)** — How Florabase separates what a plant *is* (botanical
   identity) from what you *have* (seed lots, sowings, cuttings, plants, groups, harvests, and
   locations), and how partial dates and approximate quantities work.
2. **[Your first hour](first-hour.md)** — A step-by-step walkthrough from an empty database to your
   first botanical identity, supplier, order, seed lot, sowing, germination count, individual
   plant, plant group, extraction, and reversal.
3. **[Daily use](daily-use.md)** — Recording Journal entries (for today, a past date, or an unknown
   date), adding photos and picking a primary photo, scheduling and completing activities on
   **Today**, and moving records in bulk.
4. **[Harvest and seed saving](harvest-and-seed-saving.md)** — Recording a harvest from a plant or
   plant group, tracking stored material, converting saved seeds into a new seed lot, and reading
   the full lineage chain.
5. **[Cuttings and vegetative propagation](cuttings.md)** — Recording cuttings material lots,
   running rooting attempts, logging rooting checks, establishing rooted plants or groups, and
   recording failed or unknown-count attempts.
6. **[Where material came from: acquisitions](acquisitions.md)** — Answering "Where did it come
   from?" when you add material, recording wild collections with collector and permit, accession
   numbers and their template, and how derived records show their parent's accession.
7. **[Finding things and printing labels](finding-things-and-labels.md)** — Using global search,
   filters, and **Saved views**, printing QR labels in **Small**, **Medium**, or **Large** format,
   and looking up a record from a label link or camera scan.
8. **[Your data: CSV import and export](your-data.md)** — Exporting your records to CSV, previewing
   and confirming a CSV import, and where to find backup, restore, and upgrade instructions.
9. **[Optional reference data](reference-data.md)** — What optional botanical reference snapshots
   (taxonomy, native ranges, species distribution) add, and what works out of the box without them.
10. **[Troubleshooting](troubleshooting.md)** — What to do if your session expires while editing,
   if a save fails, if you forget your password, if a list looks empty, or if you use Florabase on
   a phone.
