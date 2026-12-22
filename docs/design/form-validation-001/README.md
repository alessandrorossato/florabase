# FORM-VALIDATION-001: one form contract

> Summary: Phase 1 design for FORM-VALIDATION-001 (beta.15 wave 2): the `Field`, `FieldGroup` and `FormLayout` API, an error model that uses the API's `loc` paths instead of matching English text, the inventory of every form, the backend errors that carry no field path, and the edit structure, with the approved rulings.

Status: **approved** by Alessandro on 2026-12-21, all four recommendations (section 7). Counts and paths were re-checked on `30b2c265`.

## 1. What happens today

A failed save goes through three lossy steps:

1. The API returns every error with a path, for example `["body", "items", 1, "quantity", "value"]`.
2. A per-domain helper (`seedLotValidationMessages`, `sowingValidationMessages`, `plantValidationMessages`,
   `locationValidationMessages`, `geographyValidationMessages`, `supplierValidationMessages`, `validationMessages`) turns
   the list into sentences and drops the path. They also choose the sentence by looking for words such as "zero" or
   "not be blank" in the server's English text.
3. `FormSections` guesses the field again: 73 regular expressions over the first message, or over the first path
   returned by `firstValidationField`.

Results: only the first error reaches a field; in `page` mode its message is printed twice (list and section); the
field is not marked or linked to the message; rewording a sentence can move focus to a different field.

| Fact in the brief | On `30b2c265` |
| --- | --- |
| 73 `match: /.../` entries | Confirmed: Seed lots 15, Sowings 14 + 11, Plants 12, Provenance sites 6, Botanical profiles 5, Sowing descendant wizard 4, Identities 3, Harvests 2, `dateControls.ts` 1 |
| `formValidation.ts` reads only the first `detail` item | Confirmed |
| `aria-invalid` in 5 component files | Confirmed: identity editor, reconciliation, History filter, label scan, Account |
| 11 `FormSections` callers | Confirmed. `edit` tabs: Harvest, Supplier, Sowing, Identity, Profile, Plant, Seed lot, Provenance site. `create` tabs: Provenance site only |
| Sticky bars per feature | Confirmed. `form-section*` selectors: 157 lines in 11 stylesheets; `collection-form`: 96 lines in 9 |
| UX-22 picker opens on focus | **Already fixed**: `ReferencePicker` has `openOnFocus = false` by default and no caller enables it. A test pins it in phase 2 |
| UX-23 common name rows | **Already fixed** by ENTRY-FLOW-001 (`CommonNamesField`) |
| UX-25 Account checkbox | Markup and CSS look right (`.checkbox-label` is a flex row). To be confirmed on screen in phase 2, with the heading separators |

## 2. Error model

### 2.1 One shape

```ts
// components/form/formErrors.ts
export interface FormError {
  /** Form key such as "quantity.value" or "items.1.description"; null when no field owns it. */
  field: string | null;
  message: string;
}
```

Client checks return `FormError[]` directly: `{ field: "quantity.value", message: t("…") }`. Server failures are
converted by one function. Nothing downstream knows which side an error came from.

```ts
export interface FormErrorSpec {
  /** Payload path prefix -> form key, only where the two differ. Longest prefix wins. */
  aliases?: Record<string, string>;
  /** Domain error code -> form key, for `detail: { code, message }`. */
  codes?: Record<string, string>;
  /** Labels for summary links and generic sentences. */
  labels: Record<string, string>;
  /** Better wording for one field and one error type or code. */
  messages?: Record<string, string>;
  /** Shown when the failure has no usable text (5xx, network). */
  fallback: string;
}

export function formErrorsFrom(failure: unknown, spec: FormErrorSpec): FormError[];
```

`401` and cancelled requests stay with the caller, as now.

### 2.2 How a server error finds its field

1. **`detail` is a list.** Every item is read. `body` is removed from `loc` and the rest is joined with dots:
   `["body","common_names",1,"name"]` becomes `common_names.1.name`. Then aliases apply.
2. **The form key is looked up among the mounted fields**, dropping the last segment until one matches. So
   `quantity.is_approximate` lands on the `quantity` group, and an unknown key ends in the summary.
3. **`detail` is `{ code, message }`.** `spec.codes[code]` gives the field. An unlisted code goes to the summary. The
   optional `field` that the profile endpoint already sends is used first.
4. **`detail` is a plain string**, or anything else: summary.

The wording of a message is never read to choose a field or another message. A test fails if `.includes(`, `.match(` or
a `RegExp` appears in `components/form/`.

### 2.3 Which sentence is shown

By error `type`, not by text: `missing`, `string_too_long`, number bounds and similar types have one shared catalogue
sentence using the field's label. `value_error` items are Florabase's own rules, so their server sentence is shown
without the "Value error, " prefix. Coded errors keep the sentences the domain catalogues already have. The seven
`*ValidationMessages` helpers and `firstValidationField` are deleted.

### 2.4 Behaviour

- Validation runs on submit. When the user changes a field, only that field's error clears.
- All migrated forms use `noValidate`. Native limits (`required`, `pattern`, `maxLength`, the custom validity of the date
  controls) are still read, but through `element.validity`, so they appear in the same place as the others.
- **Each message appears once.** A field error is under its field. With two or more errors, a summary at the top says
  "3 fields need attention" and lists the **field labels** as links, not the messages again.
- An error without a field is printed as text in that same top area, also when it is the only one.
- Focus goes to the first invalid field in page order. A closed `<details>` around it is opened first. If no error has a
  field, focus goes to the top area.
- Values are never reset by a failed save. Forms are not remounted on error.
- List rows: the request keeps the row order, so index `1` is the second rendered row. Common names drop empty rows
  before sending, so that form passes the index map through `aliases`.

## 3. Components

New folder `frontend/src/components/form/`, styles in `@layer components`.

### 3.1 `Field`

```tsx
<Field name="quantity.value" label={t("…")} help={t("…")} required>
  {(control) => <input {...control} value={…} onChange={…} />}
</Field>
```

`control` is `{ id, name, required, "aria-invalid", "aria-describedby", "data-field" }`. A function child keeps it
type-safe for inputs, selects, textareas and pickers without cloning elements. `id` can be passed, so existing ids and
deep links stay. The label is `FieldLabel`; help is `FieldHelp`. `aria-describedby` holds the help id and, when invalid,
the error id. An invalid control gets `--danger` as border colour plus an icon and text, so colour is not the only sign.

Composite controls take the same props: `ReferencePicker`, `PartialDateField`, `QuickAddNameField`, `CoordinateFields`
gain `error` and `fieldName`. Hidden or read-only controls never receive focus.

### 3.2 `FieldGroup`

`<fieldset data-field={name}>` with a `FieldLabel as="legend"`, help and one error line, for quantity, partial date,
temperature range, coordinates and location scopes. It receives errors that belong to the group, such as "minimum is
above maximum"; focus then goes to its first control.

### 3.3 `FormSection`

`<section>` with a heading, optional description and an `id` for deep links. Always visible.

### 3.4 `FormLayout`

```tsx
<FormLayout
  errors={errors}
  labels={labels}
  onSubmit={submit}
  pending={pending}
  resetKey={…}
  initialSection="native-range"
  actions={{ submit: …, cancel: …, extra: … }}
>
  <FormSection id="essentials" title={…}>…</FormSection>
</FormLayout>
```

- It owns the `<form noValidate>`, the error context read by `Field`, the summary, focus, the scroll area and **one**
  action bar.
- Action bar: sticky at the bottom, Cancel left and submit right, `env(safe-area-inset-bottom)` and
  `--wb-obscured-bottom` included, so on a phone it sits above the navigation bar. Focused fields use
  `scroll-margin` so the bar never covers them.
- In a dialog the dialog body is the only scroll area. On a page it is the page.
- The unsaved-changes guard stays `useUnsavedChangesGuard`, owned by the screen because it also covers navigation.
  `FormLayout` takes its `onCancel`.
- `FormResetContext` and `resetKey` keep their current meaning (RecordResetNoRemount tests).

`FormSections` and `formValidation.ts` are removed when the last caller has moved.

### 3.5 Steppers

`FormSteps` ("Step N of M", an `<ol>` with `aria-current="step"`) for flows that are really sequential: the seed lot
sowing wizard (2 stages), pot on (details, preview), the spreadsheet import, and `+ Record`. Each step validates its own
fields before moving on. A server error on an earlier step goes back to that step and focuses the field.
`SowingDescendantWizard` is one page today and stays one page.

## 4. Structure for editing

**Proposal: one page with visible sections, the same component tree for create and edit.** Create already works this
way for all but one form, so edit gains the layout people already know, a hidden invalid field becomes impossible, and
browser search finds everything. The forms are not long enough to need hiding: Plant has three sections, Sowing five.

Collapsible sections were considered: shorter at first sight, but they hide fields again and need state for open,
closed and invalid. They remain only where "More details" exists today, and open by themselves on an error.

**The identity editor is different.** It is one dialog with four independent parts (names, reference text, native range,
cover), each with its own save and endpoint. One long page would show four save buttons, and one bar could not say what
it saves. Proposal: keep one part visible at a time, chosen from a plain section list (`<nav>` with `aria-current`), and
make each part its own `FormLayout`. No required field can be hidden from the form being submitted. Unsaved values
survive a switch, as now, and a part with unsaved changes is marked in the list. The profile's own three nested tabs
become one page. `initialSection` keeps the links from the record page working.

## 5. Inventory

"Text" means the field is found by matching words. "Block" means one message for the whole form, no field marked.

### 5.1 `FormSections` callers

| Form | File | Structure now | Errors now | Target |
| --- | --- | --- | --- | --- |
| Seed lot | `seed-lots/SeedLotScreen.tsx` | create page, edit tabs | 15 text + first `loc`; message twice | `FormLayout`, one page |
| Sowing | `sowings/SowingScreen.tsx`, `SowingFormFields.tsx` | create page, edit tabs | 14 + 11 text | `FormLayout`; fields shared with the wizard |
| Plant, plant group | `plants/PlantScreen.tsx` | create page, edit tabs | 12 text | `FormLayout` |
| Harvest | `harvests/HarvestForm.tsx` | create page, edit tabs | 2 text; reads the first `items` index | `FormLayout`; `items.N.*` keys |
| Harvest to seed lot | `harvests/ConversionDialog.tsx` | page | Block | `FormLayout` |
| Supplier | `suppliers/SupplierScreen.tsx` | create page, edit tabs | Block | `FormLayout` |
| Identity editor | `botanical-identities/BotanicalIdentityScreen.tsx` | edit tabs | 3 text, and `startsWith(label)` | Section list, section 4 |
| Reference text | `botanical-profiles/BotanicalProfilePanel.tsx` | nested edit tabs | 5 text | One page |
| Provenance site | `provenance-sites/ProvenanceSiteManager.tsx` | create and edit tabs | 6 text | `FormLayout` in its dialog |
| Sow from seed lot | `propagation/SeedLotSowingWizard.tsx` | 2 stages | Shared sowing list | `FormSteps` + `FormLayout` |
| Plant from sowing | `propagation/SowingDescendantWizard.tsx` | page | 4 text | `FormLayout` |

### 5.2 Dialogs named in the brief

| Form | File | Errors now | Target |
| --- | --- | --- | --- |
| Order | `orders/OrderScreen.tsx` | Block, server text joined | `FormLayout`; own footer removed |
| Location create, edit | `locations/LocationScreen.tsx` | Block, two copies | `FormLayout`; parent and scopes as fields |
| Move | `move/MoveDialog.tsx` | Block + focus on the date | `Field`; row conflicts stay a list |
| Pot on, split | `propagation/PotOnDialog.tsx` | Block list | `FormSteps` |
| Stored material | `harvests/InventoryDialog.tsx` | Block | `FormLayout` |
| Cuttings: lot, start, edit, observation, establish | `ui-pages/Cuttings/CuttingForm.tsx`, `CuttingDetails.tsx` | Block, server text joined | `FormLayout` |
| New identity | `IdentityCreateDialog.tsx`, inline form in `BotanicalIdentityScreen.tsx` | Block; name marked | `FormLayout` |
| Acquisition, numbering, link | `acquisitions/AcquisitionsScreen.tsx`, `LinkedAcquisition.tsx` | Block; a 422 list shows only the fallback | `FormLayout` |
| Password | `settings/AccountScreen.tsx` | Correct field, message at the bottom | `Field`, same rules |
| Field capture | `field-capture/FieldCaptureScreen.tsx` | Block | Own flow kept; error display through `Field` |

### 5.3 Forms outside the brief's list

| Form | File | Proposal |
| --- | --- | --- |
| `+ Record`: acquire, add species | `record/AcquireFlow.tsx`, `AddSpeciesFlow.tsx` | **Add to this wave**: the main way to create records |
| Cross | `crosses/CrossDialog.tsx` | **Add**: same pickers and date control |
| Geographic place | `geographic-places/GeographyScreen.tsx` | **Add**: same shape as Location |
| Small creates inside Seed lot (supplier, place, location, site) | `seed-lots/SeedLotScreen.tsx` | **Add**: same file, same helpers |
| Spreadsheet import | `import-export/SheetImportWizard.tsx` | Step header only; its row errors are a report |
| Re-identify, reconciliation, schedule, journal, germination, media, photos, covers, saved views, API tokens, QR address, sign-in, bulk care, native share and server setup, online sources, native range enrichment, supplier filters | various | Later. They have no text matching. Journal and Settings are out of scope in the brief |

## 6. Backend errors without a field path

I ran the real Pydantic models behind FastAPI to confirm the paths. Field validators and nested models return a usable
path (`common_names.1.name`, `acquisition_date`, `items.1.quantity.kind`). Three groups do not.

### 6.1 Cross-field rules: 422 with `loc: ["body"]`

A rule on the whole model has no field, only an English sentence. The form can already see each of these before saving,
so the same rule is checked on the client **with a field**, and the server version is only a safety net shown in the
summary. "Missing" marks rules the form does not check today, so users can reach the server error.

| Model | Rule | Client check today | Field |
| --- | --- | --- | --- |
| Seed lot | Zero only when exhausted, and exact | Yes | `quantity.value` |
| Seed lot | Detail only for Other; producer and cross only for own production | The form clears them | summary |
| Sowing | Minimum temperature above maximum | Yes | `temperature` group |
| Sowing | Germinated above exact seed count | Yes | `germinated_count` |
| Plant | Sowing and direct origin exclusive; detail only for Other | The form clears them | summary |
| Plant group | Exact zero only for completed, dead, discarded | Yes | `quantity.value` |
| Provenance site | Latitude and longitude together | **Missing** | the empty one |
| Provenance site | Accuracy needs coordinates | **Missing** | `coordinate_accuracy_m` |
| Order | Price and currency together | **Missing** (only marked as required) | the empty one |
| Identity | Same common name twice in one language | **Missing** | second row |
| Cutting lot | Identity or mother required | Yes | `botanical_identity_id` |
| Cutting attempt | Temperature order; end before start; rooted above start; failed with survivors | **Missing** | the later field |
| Harvest | Exactly one source | Yes | source picker |
| Stored material | Depleted has no quantity; use all has no amounts | The form clears them | summary |
| Acquire, quick add, field capture | "Give either … or …" | Not reachable from the form | summary |
| Any | Lifecycle "reversed" set by hand | Not offered | summary |

These are existing rules checked earlier, not new ones. Order: ORDER-002 replaces the pair rule with "currency is
required when any amount is recorded", so phase 2 follows whichever version is on `main`.

### 6.2 Domain errors: `{ code, message }` on 404, 409 or 422

The code is stable, so a table per form maps it to a field.

| Form | Codes tied to a field | Codes shown in the summary |
| --- | --- | --- |
| Seed lot | `botanical_identity_not_found`, `supplier_not_found`, `location_not_found`, `location_scope_not_supported`, `geographic_place_not_found`, `provenance_site_not_found`, `producer_plant_not_found`, `producer_plant_group_not_found`, `producer_is_historical`, `order_not_found`, `order_source_conflict`, `order_supplier_conflict`, `external_parent_not_found`, `cross_not_found`, `cross_seed_parent_mismatch`, `cross_failed`, `accession_number_taken` | `stale_purchase_context`, `purchase_context_changed`, `harvest_conversion_origin_immutable`, `reversed_lifecycle_immutable` |
| Sowing | `seed_lot_not_found`, `seed_lot_reversed`, `location_not_found`, `location_scope_not_supported`, `sowing_after_observation` (date), `observations_exceed_seeds` (quantity) | `reversed_*_immutable` |
| Sow from seed lot | above, plus `seed_lot_quantity_exceeded`, `partial_usage_quantity_required`, `incompatible_seed_quantities`, `exact_source_requires_exact_usage`, `use_all_exact_quantity_mismatch` (quantity); `approximate_remainder_required`, `invalid_approximate_remainder`, `exact_remainder_is_derived`, `unknown_source_numeric_remainder` (remainder) | `seed_lot_not_active`, `propagation_concurrency_conflict` |
| Plant, group | `botanical_identity_not_found`, `sowing_not_found`, `supplier_not_found`, `location_not_found`, `location_scope_not_supported`, `geographic_place_not_found`, `provenance_site_not_found`, `accession_number_taken` | `*_immutable`, `plant_group_not_active`, `plant_group_quantity_exhausted`, `reversed_sowing_is_historical` |
| Pot on, split | `plant_group_quantity_exceeded` (count), location and identity codes | `stale_preview`, `sowing_not_active`, `plant_group_not_active` |
| Harvest | `invalid_harvest_item`, `harvest_item_has_inventory` (materials group: the code does not say which line) | `harvest_conversion_source_immutable` |
| Stored material | `incompatible_inventory_quantity`, `initial_inventory_quantity_exceeded`, `exact_disposition_quantity_required`, `inventory_quantity_exceeded` (amount); `approximate_remainder_required`, `exact_remainder_derived`, `unknown_inventory_remainder` (remainder); `location_not_found` | `inventory_already_tracked`, `inventory_depleted`, `inventory_has_dispositions` |
| Harvest to seed lot | `positive_seed_quantity_required`, `exact_transfer_mismatch`, `use_all_remainder` | `seed_material_required`, `seed_weight_unit_required`, `inventory_depleted` |
| Cuttings | `mother_not_found`, `historical_mother`, `order_not_found`, `order_supplier_mismatch`, `location_not_found`, `use_all_quantity_mismatch`, `attempt_quantity_required`, `exact_stock_requires_exact_use`, `insufficient_stock` (quantity); `approximate_remainder_required`, `unknown_stock` (remainder); `observed_count_exceeds_quantity`, `rooted_count_exceeded` (count) | `cutting_record_changed`, `cutting_concurrency_conflict`, `lot_not_active`, `*_reversed`, `attempt_has_descendants`, `attempt_cannot_establish` |
| Order | `supplier_not_found`, `supplier_retired`, `order_supplier_conflict` | `invalid_order` |
| Location | `location_parent_not_found`, `location_cycle`, `location_retired_ancestor` (parent); `location_scope_in_use` (scopes) | `location_active_descendants` |
| Geographic place | `geographic_place_parent_not_found`, `geographic_place_cycle`, `geographic_place_retired_ancestor` | `canonical_geographic_place_immutable`, `geographic_place_active_descendants` |
| Provenance site | `geographic_place_not_found` | none |
| Supplier | `geographic_place_not_found` | none |
| Identity create, edit | duplicate conflict (scientific name, with the link to the existing one, as now) | `botanical_identity_merged` |
| Reference text | `profile_attribution_verbatim_clear` (sends `field`) | `botanical_profile_empty` |
| Acquisition | `accession_number_taken`, `accession_allocation_failed` (number) | `acquisition_on_derived_record` |
| Cross | `botanical_identity_not_found`, `external_parent_not_found`, `external_parent_name_taken`, `self_cross_by_record`, `parent_is_historical` (pollen parent); `cross_code_taken` (code) | `stale_cross`, `cross_has_seed_lots` |
| Move | `target_location_not_found` | `selection_conflict`, `stale_preview`, `all_unchanged` |
| Password | `invalid_current_password`, `invalid_new_password`, `password_unchanged` | `invalid_password_request` |

Three gaps found here are fixed by reading codes everywhere: Provenance site hides a 404 behind a generic sentence; Seed
lot shows the generic "could not save" for every non-order 404 and 409; Acquisition ignores 422 lists.

### 6.3 Errors that lose their paths on the server

| Where | What happens | Reachable from the form? |
| --- | --- | --- |
| `entry/service.py`, `quick_add/service.py`, `field_captures/service.py`: `invalid_record` | Validates a second model and joins the messages with `; ` | Hardly: the request model repeats almost every rule |
| `orders/service.py`: `invalid_order` | A `PATCH` that breaks the price and currency rule returns Pydantic's raw multi-line text | **Yes, today.** The client check in 6.1 closes it |
| `auth/http_safety.py` | Hides details on purpose, so nothing about a password leaks | Yes, and it must stay. The form checks length and match first |
| `import_wizard`, `import_export`, API tokens: plain string `detail` | One sentence | Shown as text, as now |

### 6.4 Proposal: no API change

With the client checks in 6.1 and the code tables in 6.2, no error a user can cause lacks a field, except those that
belong to the whole record. The alternative is to give the cross-field rules a stable `type`
(`PydanticCustomError`) and return paths for `invalid_record`. It does not change the OpenAPI schema, but it touches about
50 validators in 14 domains for errors the forms would no longer produce. It is worth doing when another client, such as the public
API, needs it.

## 7. Rulings

The recommended option was approved for all four choices.

| # | Choice | Approved |
| --- | --- | --- |
| 1 | Edit structure: one page with sections, or collapsible sections | One page |
| 2 | Identity editor: section list with one part at a time, or all four parts on one page with four save buttons | Section list |
| 3 | Backend: no change, or stable types for cross-field rules | No change |
| 4 | Scope: only the brief's list, or also `+ Record`, Cross, Geographic place and the small creates in Seed lot | Also those four |

Settled by default unless told otherwise: validation on submit only; the summary lists field names, not messages; a
single error without a field is shown at the top.

## 8. Phase 2 plan

Phase 2 starts after the rulings and after merging `origin/main` with batch 2. IDENTITY-USAGE-001 and ENRICHMENT-008 both
change `BotanicalIdentityScreen.tsx`, and ORDER-002 changes the order rules, so those two forms come last.

1. `components/form/` with tests: all errors read, nested and list paths, plain string, code table, summary, focus,
   `<details>`. Shared test helper `expectInvalidField(form, field)`.
2. Seed lot, with its CSS moved out of `seed-refinement.css` and the shared `*-layout.css` files. This is the reference.
3. Sowing and both sowing wizards; Plant.
4. Harvest, stored material, conversion; Supplier; Provenance site.
5. Location, Geographic place, Move, Pot on, Cross, Cuttings, Acquisition, Account.
6. `+ Record`, Field capture error display.
7. Identity editor, reference text, identity create; Order.
8. Remove `FormSections`, `formValidation.ts`, `errorFields`, the old CSS. Guards: ESLint `no-restricted-syntax` for
   `match: /…/` properties and for `role="tablist"` outside `RecordTabs`. Update `ui-contract.md`, tighten the stylelint
   baseline, register the feature and the test files.

Existing tests that click edit tabs will change on purpose; each one is listed in the report. Screenshots: every form,
empty and with errors, at 360x800 and 1440x900, light and dark, base and tip.

**Main risk:** the CSS. Form rules are spread over 11 stylesheets with long selectors, so each commit moves one
feature's rules and compares screenshots before the next.
