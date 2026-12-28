# Where material came from: acquisitions

An **acquisition** groups the plants, seeds and cuttings that arrived together, and records where
they came from — for example, a parcel from a nursery, a seed swap, or a day of wild collecting.
What you paid and who you bought from stays in **Orders**; an acquisition is about the material
itself and its origin:

- **Collected in the wild**: collected from the wild.
- **Grown from wild material**: grown from wild-collected parents.
- **From a garden, nursery or grower**: raised in a garden or nursery.
- **Unknown**: the origin is not known.

If you use botanic-garden conventions, an acquisition can also carry an **accession number**, and
its detail page notes the matching ITF2 provenance code (`W`, `Z`, `G`, or `U`).

You do not need acquisitions to use Florabase. Suppliers, orders, provenance places and sites stay
on each record as before; an acquisition only groups what arrived together when you want it.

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
an origin; Florabase then records an acquisition with that number (suggested origin **From a garden,
nursery or grower** for your own material, **Unknown** otherwise). If you leave both empty, no
acquisition is recorded.

## 2. Records raised from your material show its accession

A record that comes from another record in your collection does not get its own acquisition. It
shows the acquisition of the record it comes from, marked **inherited from** with a link:

- a plant raised from a Sowing shows the accession of the sown seed lot;
- seeds harvested from a plant show the plant's accession;
- a rooted plant shows the accession of its cuttings, and those show the mother's.

The pollen parent of a cross never passes its accession on: a crossed seedling shows the accession
of its seed parent's line.

## 3. Link, change or unlink

On an existing record, open **Edit**. The **Acquisition** row shows the linked acquisition:

- **Link acquisition…** or **Change…** opens a list of your acquisitions, with **New acquisition…**
  to create one with this record already included without leaving your edit form.
- **Unlink** removes the link. The acquisition itself stays.

Records that inherit their accession show it read-only. To give such a record a parent, unlink its
own acquisition first.

## 4. The Acquisitions page

Open **Collection** → **Acquisitions** to see every acquisition by its accession number or what
arrived, along with its origin, year received, counts by kind and collector. Search by accession
number, collector or collector number, and filter by **Origin** under **Filters**.

- **New acquisition** groups things that arrived together, for example a parcel. You rarely need it for
  a single plant or seed lot: answering **Where did it come from?** on that record is enough. The form
  asks where the material came from first; the collector fields appear only for **Collected in the
  wild**. Under **What arrived?** you can link several records at once, or leave it empty and link
  them later. The accession number and notes stay folded under **Accession number and notes**.
- On an acquisition's page, **Link material…** links existing records, **Edit** changes its details,
  and **Delete** removes it once nothing is linked.

### Accession numbering

By default, accession numbers are optional and typed by hand. Open **Settings** → **Recording
defaults** (or use the Settings link beside **Accession number** in the form) to set an automatic
template, for example `{year}-{seq:04}`. When a template is set, the Acquisitions page shows it at
the top:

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
