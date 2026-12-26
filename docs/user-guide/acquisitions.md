# Where material came from: acquisitions

An **acquisition** groups the material you received together: a parcel from a nursery, a seed swap,
a day of wild collecting. It can carry an **accession number** and an **ITF2 provenance type**, the
codes botanic gardens use:

- **W · Wild-collected**: collected from the wild.
- **Z · Propagated from wild material**: grown from wild-collected parents.
- **G · Garden origin**: raised in a garden or nursery.
- **U · Unknown**: the origin is not known.

You do not need acquisitions to use Florabase. Suppliers, orders, provenance places and sites stay
on each record as before; an acquisition only adds the accession on top.

## 1. Answer "Where did it come from?"

When you add a **Plant**, **Plant group**, **Seed lot** or **Cuttings** lot, the origin part of the
form starts with one question. Pick the answer that fits, and only the fields you need appear:

| Answer | What you fill in |
|---|---|
| **Bought** | Supplier and, for seed lots and cuttings, the Order. For seeds, tick **Seeds from purchased fruit** when you took them from fruit. |
| **Gift or swap** | Who gave it to you (as a Supplier) and the date. |
| **My own seed or cutting** | The record it came from: a Sowing for plants, the mother specimen for cuttings. For seeds you collected outside your collection, tick **I collected them outside my collection**. |
| **Collected in the wild** | Where (place and precise site), and the wild-collection details below. |
| **Unknown** | Nothing more. |

Click **Something else…** for any other origin and describe it in a few words.

### Wild collections

**Collected in the wild** always records an acquisition of type **W**. Fill in what you know:

- **Accession number** (or leave it empty to use your numbering template, see below).
- **Collector** and **Collector number**, as written in the field notebook.
- **Permit reference**: the collecting or export permit number, as text.

A wild plant is shown as **Collected in the wild** on its page.

### Accession details for other answers

For every other answer, **Accession details** stays folded. Open it to give an accession number or
an ITF2 type; Florabase then records an acquisition with that number (suggested type **G** for your
own material, **U** otherwise). If you leave both empty, no acquisition is recorded.

## 2. Records raised from your material show its accession

A record that comes from another record in your collection does not get its own acquisition. It
shows the acquisition of the record it comes from, marked **inherited from** with a link:

- a plant raised from a Sowing shows the accession of the sown seed lot;
- seeds harvested from a plant show the plant's accession;
- a rooted plant shows the accession of its cuttings, and those show the mother's.

The pollen parent of a cross never passes its accession on: a crossed seedling shows the accession
of its seed parent's line.

## 3. Link, change or unlink

On an existing record, open **Edit**. The **Acquisition** row shows the linked accession:

- **Link acquisition…** or **Change…** opens a list of your acquisitions.
- **Unlink** removes the link. The acquisition itself stays.

Records that inherit their accession show it read-only. To give such a record a parent, unlink its
own acquisition first.

## 4. The Acquisitions page

Open **Collection** → **Acquisitions** to see every acquisition with its type, collector and number of
linked records. Search by accession number, collector or collector number, and filter by ITF2 type
under **Filters**.

- **New acquisition** groups things that arrived together, for example a parcel. You rarely need it for
  a single plant or seed lot: answering **Where did it come from?** on that record is enough. The form
  asks the same question first and works out the ITF2 type from your answer; the collector fields
  appear only for **Collected in the wild**. Under **What arrived?** you can link several records at
  once, or leave it empty and link them later. The accession number and notes are under **Accession
  number and notes**.
- On an acquisition's page, **Link material…** links existing records, **Edit** changes its details,
  and **Delete** removes it once nothing is linked.

### Accession numbering

The Acquisitions page shows how new accession numbers are made. Click **Change in Settings** (or open
**Settings** → **Recording defaults**) to set a template, for example `{year}-{seq:04}`:

- `{seq}` is the running number; `{seq:04}` pads it to four digits (`0001`).
- `{year}` is the year the material was received, or the current year when that is not recorded.
  Each year starts again at 1.

A number you type always wins. Changing the template never renumbers existing acquisitions, and an
accession number is unique regardless of capital letters.

## 5. Labels, search and export

- Printed labels add one **Accession:** line when the record has an accession, its own or inherited.
- Global search finds acquisitions by accession number, collector, collector number or permit.
- The full data export includes an `acquisitions` table, and each material table has its
  `acquisition_id`.
