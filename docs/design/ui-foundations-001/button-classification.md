# UI-FOUNDATIONS-001: F-24 Button Classification

> Summary: Classification of every bare `<button type="button">`, computed-class `<button type="button">`, and variantless `.button-link` for F-24 (`button--primary` vs neutral default).

Total classified: **199** (64 primary, 135 neutral).

| File | Line | Form | Label | Choice | Reason |
| --- | ---: | --- | --- | --- | --- |
| `App.tsx` | 1051 | bare `<button type="button">` | `{t("app.retrySignOut")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `App.tsx` | 1286 | bare `<button type="button">` | `{t("app.retrySessionRestoration")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `appearance/AppearanceModeControl.tsx` | 57 | bare `<button type="button">` | `{appearanceLabels[value]}` | **neutral** | Toggle, tab, radio, or chip styled by its container |
| `botanical-identities/BotanicalIdentityScreen.tsx` | 687 | bare `<button type="button">` | `{t("botanicalIdentityScreen.startSowing")}` | **primary** | Primary confirmation, creation, or progression action |
| `botanical-identities/BotanicalIdentityScreen.tsx` | 1069 | bare `<button type="button">` | `{t("botanicalIdentityScreen.retryCollection")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `botanical-identities/BotanicalIdentityScreen.tsx` | 2537 | bare `<button type="button">` | `{t("botanicalIdentityScreen.retry")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `botanical-identities/BotanicalIdentityScreen.tsx` | 2705 | bare `<button type="button">` | `{t("botanicalIdentityScreen.retryDirectory")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `botanical-identities/BotanicalIdentityScreen.tsx` | 3065 | bare `<button type="button">` | `{t( "botanicalIdentityScreen.selectExistingBotanicalIdentity", )}` | **primary** | Primary confirmation, creation, or progression action |
| `botanical-identities/CommonNamesField.tsx` | 177 | computed `{`button--secondary common-names-row__preferred${row.is_pref` | `{t("commonNames.preferred")}` | **neutral** | Computed class styled by component/container |
| `botanical-identities/ExternalBotanicalDataPanel.tsx` | 399 | bare `<button type="button">` | `{busyId === candidate.external_id ? t("externalBotanicalDataPanel.link` | **primary** | Primary confirmation, creation, or progression action |
| `botanical-identities/IdentityNativeRange.tsx` | 83 | bare `<button type="button">` | `{t("identityNativeRange.retryNativeRangeEvidence")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `botanical-identities/IdentityOrigins.tsx` | 54 | bare `<button type="button">` | `{t("identityOrigins.retryCollectionOrigins")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `botanical-identities/IdentitySourceAction.tsx` | 162 | bare `<button type="button">` | `{t("identitySourceAction.retrySources")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `botanical-profiles/BotanicalNativeRangeManager.tsx` | 219 | bare `<button type="button">` | `{t("botanicalNativeRangeManager.retryNativeRange")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `botanical-profiles/BotanicalNativeRangeManager.tsx` | 324 | bare `<button type="button">` | `{pending ? t("botanicalNativeRangeManager.saving") : t("botanicalNativ` | **neutral** | Contextual non-primary action |
| `botanical-profiles/BotanicalProfilePanel.tsx` | 370 | bare `<button type="button">` | `{t("botanicalProfilePanel.retryProfile")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `botanical-profiles/BotanicalProfilePanel.tsx` | 388 | bare `<button type="button">` | `{t("botanicalProfilePanel.addProfile")}` | **primary** | Primary confirmation, creation, or progression action |
| `botanical-profiles/NativeRangeEnrichmentPanel.tsx` | 430 | bare `<button type="button">` | `{t("nativeRangeEnrichmentPanel.confirmThisTaxon")}` | **primary** | Primary confirmation, creation, or progression action |
| `botanical-profiles/NativeRangeEnrichmentPanel.tsx` | 463 | bare `<button type="button">` | `{t("nativeRangeEnrichmentPanel.retrieveSourceProposal")}` | **primary** | Primary confirmation, creation, or progression action |
| `botanical-profiles/NativeRangeEnrichmentPanel.tsx` | 683 | bare `<button type="button">` | `{t("nativeRangeEnrichmentPanel.applyReviewedChanges")}` | **primary** | Primary confirmation, creation, or progression action |
| `botanical-profiles/NativeRangeEnrichmentPanel.tsx` | 714 | bare `<button type="button">` | `{t("nativeRangeEnrichmentPanel.confirmApply")}` | **primary** | Primary confirmation, creation, or progression action |
| `botanical-profiles/WcvpOriginProposalDialog.tsx` | 230 | bare `<button type="button">` | `{submitting ? isReplace ? t("wcvpOriginDialog.replacing") : t("wcvpOri` | **primary** | Primary confirmation, creation, or progression action |
| `bulk/BulkLocation.tsx` | 226 | bare `<button type="button">` | `{t("bulkLocation.logEventCount", { count: String(careRecords.length), ` | **primary** | Primary confirmation, creation, or progression action |
| `collection/DashboardSearch.tsx` | 432 | bare `<button type="button">` | `{t("dashboardSearch.retry")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `collection/DashboardSearch.tsx` | 652 | bare `<button type="button">` | `{t("dashboardSearch.remove", { label: chip.label })}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `collection/DashboardSearch.tsx` | 700 | bare `<button type="button">` | `{t("dashboardSearch.retrySearch")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `components/Action.tsx` | 23 | computed `{`control-action ${variantClass}` | `{icon && } {children} {trailingIcon && }` | **neutral** | Computed class styled by component/container |
| `components/Action.tsx` | 85 | computed `{`control-icon-button button--secondary ${className}` | `{visibleLabel}` | **neutral** | Computed class styled by component/container |
| `components/ConfirmDialog.tsx` | 116 | computed `{tone === "danger" ? "button--danger" : "button--primary"}` | `{pending && pendingLabel ? pendingLabel : confirmLabel}` | **primary** | Computed class uses explicit `button--primary` when active/primary |
| `components/DirectoryPage.tsx` | 142 | computed `{`ui-directory-trigger ${className}` | `{children}` | **neutral** | Computed class styled by component/container |
| `components/DirectoryTools.tsx` | 148 | bare `<button type="button">` | `{t("directoryTools.done")}` | **primary** | Primary confirmation, creation, or progression action |
| `components/FormSections.tsx` | 121 | bare `<button type="button">` | `{label}` | **neutral** | Toggle, tab, radio, or chip styled by its container |
| `components/FormSections.tsx` | 202 | bare `<button type="button">` | `{t("formSections.next")}` | **primary** | Primary confirmation, creation, or progression action |
| `components/WorkspaceBoundary.tsx` | 25 | bare `<button type="button">` | `{t("workspaceBoundary.reloadAndTryAgain")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `components/WorkspaceUI.tsx` | 157 | `.button-link` | `{action.label}` (`variant === "primary"`) | **primary** | Computed class emits `button-link button--primary` when primary |
| `components/WorkspaceUI.tsx` | 169 | computed `{ variant === "primary" ? "button--primary" : "button--secondary" }` | `{action.label}` | **primary** | Computed class uses explicit `button--primary` when primary |
| `components/detail/ActivityTimeline.tsx` | 272 | computed `{`record-actions__item${act.danger ? " record-actions__item-` | `{act.label}` | **neutral** | Computed class styled by component/container |
| `components/detail/RecordTable.tsx` | 148 | computed `{`record-actions__item${act.danger ? " record-actions__item-` | `{act.label}` | **neutral** | Computed class styled by component/container |
| `enrichment-sources/IdentitySourcesPanel.tsx` | 296 | bare `<button type="button">` | `{photoBusy === "accept" ? t("panel.photoAdding") : t("panel.photoAdd")` | **primary** | Primary confirmation, creation, or progression action |
| `events/EventJournal.tsx` | 594 | bare `<button type="button">` | `{t("eventJournal.addEntry")}` | **primary** | Primary confirmation, creation, or progression action |
| `events/EventJournal.tsx` | 623 | bare `<button type="button">` | `{t("eventJournal.retryJournal")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `events/EventJournal.tsx` | 638 | bare `<button type="button">` | `{t("eventJournal.addTheFirstEntry")}` | **primary** | Primary confirmation, creation, or progression action |
| `events/EventJournal.tsx` | 663 | bare `<button type="button">` | `{item === "all" ? t("eventJournal.all") : item === "care" ? t("eventJo` | **neutral** | Toggle, tab, radio, or chip styled by its container |
| `events/EventJournal.tsx` | 1357 | bare `<button type="button">` | `{t("eventJournal.discardChanges")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `events/GlobalEventsScreen.tsx` | 162 | bare `<button type="button">` | `{t("globalEventsScreen.retry")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `events/PhenologyHistory.tsx` | 181 | bare `<button type="button">` | `{withinYear(event)}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `geographic-places/GeographyScreen.tsx` | 787 | bare `<button type="button">` | `{t("geographyScreen.retryDirectory")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `geographic-places/GeographyScreen.tsx` | 932 | bare `<button type="button">` | `{t("geographyScreen.createLocalChild")}` | **primary** | Primary confirmation, creation, or progression action |
| `geographic-places/GeographyScreen.tsx` | 1261 | bare `<button type="button">` | `{t("geographyScreen.retryPlace")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `geographic-places/GeographyScreen.tsx` | 1414 | bare `<button type="button">` | `{t("geographyScreen.retryDirectory")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `harvests/ConversionDialog.tsx` | 368 | bare `<button type="button">` | `{t("conversionDialog.retryChoices")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `harvests/ConversionHistory.tsx` | 124 | computed `{triggerClassName}` | `{open ? t("conversionHistory.hide") : t("conversionHistory.show")}{" "` | **neutral** | Computed class styled by component/container |
| `harvests/ConversionHistory.tsx` | 143 | bare `<button type="button">` | `{t("conversionHistory.retryConversions")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `harvests/HarvestScreen.tsx` | 600 | bare `<button type="button">` | `{t("harvestScreen.recordHarvest")}` | **primary** | Primary confirmation, creation, or progression action |
| `harvests/HarvestScreen.tsx` | 705 | bare `<button type="button">` | `{t("harvestScreen.retry")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `harvests/HarvestScreen.tsx` | 763 | bare `<button type="button">` | `{t("harvestScreen.recordDisposition")}` | **primary** | Primary confirmation, creation, or progression action |
| `harvests/InventoryDialog.tsx` | 498 | bare `<button type="button">` | `{t("inventoryDialog.retryLocations")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `harvests/StoredMaterial.tsx` | 134 | bare `<button type="button">` | `{t("storedMaterial.retryHistory")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `harvests/StoredMaterial.tsx` | 335 | bare `<button type="button">` | `{t("storedMaterial.retryStoredMaterial")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `harvests/StoredMaterial.tsx` | 1045 | bare `<button type="button">` | `{t("storedMaterial.retry")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `history/HistoryScreen.tsx` | 228 | bare `<button type="button">` | `{t("historyScreen.retry")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `history/HistoryScreen.tsx` | 267 | bare `<button type="button">` | `{t("historyScreen.previousPage")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `history/HistoryScreen.tsx` | 281 | bare `<button type="button">` | `{t("historyScreen.nextPage")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `history/HistoryScreen.tsx` | 365 | bare `<button type="button">` | `{t("historyScreen.allFacts")}` | **neutral** | Toggle, tab, radio, or chip styled by its container |
| `history/HistoryScreen.tsx` | 375 | bare `<button type="button">` | `{categoryLabels[value]}` | **neutral** | Toggle, tab, radio, or chip styled by its container |
| `import-export/ImportExportScreen.tsx` | 269 | bare `<button type="button">` | `{t("importExportScreen.importASpreadsheet")}` | **primary** | Primary confirmation, creation, or progression action |
| `import-export/ImportExportScreen.tsx` | 411 | bare `<button type="button">` | `{busy === "preview" ? t("importExportScreen.validating") : t("importEx` | **primary** | Primary confirmation, creation, or progression action |
| `import-export/ImportExportScreen.tsx` | 743 | bare `<button type="button">` | `{busy === "apply" ? t("importExportScreen.importing") : t("importExpor` | **primary** | Primary confirmation, creation, or progression action |
| `import-export/SheetImportWizard.tsx` | 691 | bare `<button type="button">` | `{t("sheetImportWizard.next")}` | **primary** | Primary confirmation, creation, or progression action |
| `import-export/SheetImportWizard.tsx` | 702 | bare `<button type="button">` | `{t("sheetImportWizard.next")}` | **primary** | Primary confirmation, creation, or progression action |
| `import-export/SheetImportWizard.tsx` | 725 | bare `<button type="button">` | `{busy ? t("sheetImportWizard.checking") : t("sheetImportWizard.checkNa` | **primary** | Primary confirmation, creation, or progression action |
| `import-export/SheetImportWizard.tsx` | 744 | bare `<button type="button">` | `{busy ? t("sheetImportWizard.checking") : t("sheetImportWizard.checkRo` | **primary** | Primary confirmation, creation, or progression action |
| `import-export/SheetImportWizard.tsx` | 768 | bare `<button type="button">` | `{busy ? t("sheetImportWizard.importing") : t("sheetImportWizard.import` | **primary** | Primary confirmation, creation, or progression action |
| `lineage/AncestryExplorer.tsx` | 470 | bare `<button type="button">` | `{t("ancestryExplorer.retryAncestry")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `lineage/IdentityLineage.tsx` | 182 | bare `<button type="button">` | `{t("identityLineage.retryLineage")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `lineage/LineagePanel.tsx` | 138 | bare `<button type="button">` | `{t("lineagePanel.retryLineage")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `lineage/LineagePanel.tsx` | 144 | bare `<button type="button">` | `{t("lineagePanel.retryRecordedDescendants")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `lineage/LineagePanel.tsx` | 190 | bare `<button type="button">` | `{t("lineagePanel.retryLineage")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `lineage/LineagePanel.tsx` | 207 | bare `<button type="button">` | `{t("lineagePanel.retryRecordedDescendants")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `locations/LocationScreen.tsx` | 1008 | bare `<button type="button">` | `{t("locationScreen.retryDirectory")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `locations/LocationScreen.tsx` | 1127 | bare `<button type="button">` | `{t("locationScreen.createChild")}` | **primary** | Primary confirmation, creation, or progression action |
| `locations/LocationScreen.tsx` | 1425 | bare `<button type="button">` | `{t("locationScreen.retryLocation")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `media/MediaEditor.tsx` | 131 | bare `<button type="button">` | `{pending ? t("mediaEditor.saving") : t("mediaEditor.retrySave")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `media/MediaLinker.tsx` | 169 | bare `<button type="button">` | `{t("mediaLinker.previousRecords")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `media/MediaLinker.tsx` | 181 | bare `<button type="button">` | `{t("mediaLinker.nextRecords")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `media/MediaLinker.tsx` | 224 | bare `<button type="button">` | `{t("mediaLinker.retryLoadingRecords")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `media/MediaPicker.tsx` | 151 | bare `<button type="button">` | `{t("mediaPicker.previous")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `media/MediaPicker.tsx` | 163 | bare `<button type="button">` | `{t("mediaPicker.next")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `media/MediaPicker.tsx` | 218 | bare `<button type="button">` | `{t("mediaPicker.retryLoadingMedia")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `media/MediaQuickPreview.tsx` | 126 | bare `<button type="button">` | `{t("mediaQuickPreview.retryPreview")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `media/MediaQuickPreview.tsx` | 154 | bare `<button type="button">` | `{saving ? t("mediaQuickPreview.savingLocalCopy") : t("mediaQuickPrevie` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `media/MediaQuickPreview.tsx` | 98 | `.button-link` | `{t("mediaQuickPreview.openMediaDetails")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `media/MediaScreen.tsx` | 496 | bare `<button type="button">` | `{pending ? t("mediaScreen.savingLocalCopy") : d.content_url ? t("media` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `media/MediaScreen.tsx` | 624 | bare `<button type="button">` | `{t("mediaScreen.addNewMedia")}` | **primary** | Primary confirmation, creation, or progression action |
| `media/MediaScreen.tsx` | 765 | bare `<button type="button">` | `{t("mediaScreen.retry")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `media/MediaScreen.tsx` | 809 | computed `{                     detail.kind === "external" && !detail.` | `{t("mediaScreen.linkToAnotherRecord")}` | **neutral** | Computed class styled by component/container |
| `media/MediaScreen.tsx` | 1111 | bare `<button type="button">` | `{t("mediaScreen.previousMedia")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `media/MediaScreen.tsx` | 1141 | bare `<button type="button">` | `{t("mediaScreen.nextMedia")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `mobile/NativeApp.tsx` | 526 | bare `<button type="button">` | `{t("nativeApp.retry")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `mobile/NativeLabelScan.tsx` | 409 | computed `{scanNextClass}` | `{t("nativeLabelScan.scanNextLabel")}` | **neutral** | Computed class styled by component/container |
| `move/MoveDialog.tsx` | 190 | bare `<button type="button">` | `{t("moveDialog.done")}` | **primary** | Primary confirmation, creation, or progression action |
| `move/MoveDialog.tsx` | 269 | bare `<button type="button">` | `{t("moveDialog.retryLocations")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `move/MoveDialog.tsx` | 342 | computed `{preview ? "button--secondary" : "button--primary"}` | `{busy === "preview" ? t("moveDialog.previewing") : preview ? t("moveDi` | **primary** | Computed class uses explicit `button--primary` when active/primary |
| `move/MoveDialog.tsx` | 372 | bare `<button type="button">` | `{busy === "apply" ? t("moveDialog.moving") : t("moveDialog.applyMove",` | **primary** | Primary confirmation, creation, or progression action |
| `native-ranges/NativeCoverageMap.tsx` | 101 | bare `<button type="button">` | `{t("nativeCoverageMap.retryMapBoundaries")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `native-ranges/NativeCoverageMap.tsx` | 106 | bare `<button type="button">` | `{t("nativeCoverageMap.aboutThisMapRecordedPlaces")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `native-ranges/NativeRangesScreen.tsx` | 119 | bare `<button type="button">` | `{t("nativeRangesScreen.retry", { label })}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `native-ranges/NativeRangesScreen.tsx` | 857 | bare `<button type="button">` | `{t("nativeRangesScreen.remove", { id })}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `native-ranges/NativeRangesScreen.tsx` | 1189 | computed `{mode === "overview" ? "button--primary" : "button--secondar` | `{t("nativeRangesScreen.byPlace")}` | **primary** | Computed class uses explicit `button--primary` when active/primary |
| `native-ranges/NativeRangesScreen.tsx` | 1199 | computed `{mode === "species" ? "button--primary" : "button--secondary` | `{t("nativeRangesScreen.bySpecies", { length: String(selectedIds.length` | **primary** | Computed class uses explicit `button--primary` when active/primary |
| `native-ranges/NativeRangesScreen.tsx` | 1281 | bare `<button type="button">` | `{t("nativeRangesScreen.chooseSpeciesToCompare")}` | **primary** | Primary confirmation, creation, or progression action |
| `native-ranges/TerritoryInspector.tsx` | 287 | bare `<button type="button">` | `{t("territoryInspector.retryTerritoryIdentities")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `native-ranges/TerritoryInspector.tsx` | 382 | bare `<button type="button">` | `{t("territoryInspector.previous")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `native-ranges/TerritoryInspector.tsx` | 396 | bare `<button type="button">` | `{t("territoryInspector.next")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `occurrence-map/OccurrenceDensityMap.tsx` | 187 | bare `<button type="button">` | `{t("occurrenceDensityMap.retryOnlineBasemapTiles")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `orders/OrderPicker.tsx` | 176 | bare `<button type="button">` | `{t("orderPicker.retryOrderChoices")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `orders/OrderPicker.tsx` | 194 | bare `<button type="button">` | `{t("orderPicker.retryTransactionInformation")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `orders/OrderPicker.tsx` | 250 | bare `<button type="button">` | `{t("orderPicker.previousOrderChoices")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `orders/OrderPicker.tsx` | 261 | bare `<button type="button">` | `{t("orderPicker.nextOrderChoices")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `orders/OrderScreen.tsx` | 1145 | bare `<button type="button">` | `{t("orderScreen.retrySuppliers")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `orders/OrderScreen.tsx` | 1172 | bare `<button type="button">` | `{t("orderScreen.retryOrder")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `orders/OrderScreen.tsx` | 1365 | bare `<button type="button">` | `{t("orderScreen.retrySuppliers")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `orders/OrderScreen.tsx` | 1420 | bare `<button type="button">` | `{t("orderScreen.retryOrders")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `orders/OrderScreen.tsx` | 428 | `.button-link` | `{t("orderScreen.addSeedLot")}` | **primary** | Primary confirmation, creation, or progression action |
| `orders/PurchaseContext.tsx` | 307 | bare `<button type="button">` | `{pending ? t("purchaseContext.applying") : t("purchaseContext.applyPur` | **primary** | Primary confirmation, creation, or progression action |
| `orders/PurchaseContext.tsx` | 445 | bare `<button type="button">` | `{t("purchaseContext.retrySeedLots")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `orders/PurchaseContext.tsx` | 493 | bare `<button type="button">` | `{t("purchaseContext.previousSeedChoices")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `orders/PurchaseContext.tsx` | 503 | bare `<button type="button">` | `{t("purchaseContext.nextSeedChoices")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `photos/BotanicalIdentityCover.tsx` | 281 | bare `<button type="button">` | `{t("botanicalIdentityCover.uploadLocalImage")}` | **neutral** | Toggle, tab, radio, or chip styled by its container |
| `photos/BotanicalIdentityCover.tsx` | 291 | bare `<button type="button">` | `{t("botanicalIdentityCover.useExternalImage")}` | **neutral** | Toggle, tab, radio, or chip styled by its container |
| `photos/BotanicalIdentityCover.tsx` | 522 | bare `<button type="button">` | `{t("botanicalIdentityCover.retry")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `photos/BotanicalIdentityCover.tsx` | 535 | bare `<button type="button">` | `{pending ? t("botanicalIdentityCover.savingLocalCopy") : t("botanicalI` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `photos/BotanicalIdentityCover.tsx` | 545 | computed `{unsaved ? "button--secondary" : "button--primary"}` | `{cover ? t("botanicalIdentityCover.changeCover") : t("botanicalIdentit` | **primary** | Computed class uses explicit `button--primary` when active/primary |
| `photos/BotanicalIdentityCover.tsx` | 673 | bare `<button type="button">` | `{t("botanicalIdentityCover.retry")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `photos/PhotosSection.tsx` | 205 | bare `<button type="button">` | `{t("photosSection.previewOnce")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `photos/PhotosSection.tsx` | 219 | bare `<button type="button">` | `{t("photosSection.dismiss")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `photos/PhotosSection.tsx` | 632 | bare `<button type="button">` | `{t("photosSection.addNewMedia")}` | **primary** | Primary confirmation, creation, or progression action |
| `photos/PhotosSection.tsx` | 683 | bare `<button type="button">` | `{t("photosSection.retryPhotos")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `plants/PlantScreen.tsx` | 889 | bare `<button type="button">` | `{t("plantScreen.addJournalEntry")}` | **primary** | Primary confirmation, creation, or progression action |
| `plants/PlantScreen.tsx` | 2223 | bare `<button type="button">` | `{t("plantScreen.retry")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `plants/PlantScreen.tsx` | 2981 | bare `<button type="button">` | `{t("plantScreen.plantCapitalized")} {t("plantScreen.oneIndividuallyTra` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `plants/PlantScreen.tsx` | 2991 | bare `<button type="button">` | `{t("plantScreen.plantGroupCapitalized")} {t("plantScreen.multipleIndiv` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `plants/PlantScreen.tsx` | 4142 | bare `<button type="button">` | `{t("plantScreen.retryDetail")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `plants/PlantScreen.tsx` | 4568 | bare `<button type="button">` | `{reintegrationMutation.status === "saving" ? t("plantScreen.reintegrat` | **primary** | Primary confirmation, creation, or progression action |
| `propagation/CreationReversal.tsx` | 213 | bare `<button type="button">` | `{lifecycle === "reversed" \|\| completed ? t("creationReversal.creationR` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `propagation/PotOnDialog.tsx` | 896 | bare `<button type="button">` | `{t("potOnDialog.retry")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `propagation/PotOnDialog.tsx` | 949 | bare `<button type="button">` | `{t("potOnDialog.done")}` | **primary** | Primary confirmation, creation, or progression action |
| `propagation/PotOnDialog.tsx` | 1031 | bare `<button type="button">` | `{refreshing ? t("potOnDialog.refreshing") : source.kind === "sowing" ?` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `propagation/PotOnDialog.tsx` | 1045 | bare `<button type="button">` | `{pending ? t("potOnDialog.creating") : source.kind === "sowing" ? t("p` | **primary** | Primary confirmation, creation, or progression action |
| `propagation/SeedLotSowingWizard.tsx` | 463 | bare `<button type="button">` | `{t("seedLotSowingWizard.reviewSeedUsage")}` | **primary** | Primary confirmation, creation, or progression action |
| `provenance-map/OriginBreakdown.tsx` | 144 | bare `<button type="button">` | `{t("originBreakdown.done")}` | **primary** | Primary confirmation, creation, or progression action |
| `provenance-map/ProvenanceMapScreen.tsx` | 223 | bare `<button type="button">` | `{t("provenanceMapScreen.retry")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `provenance-sites/ProvenanceSiteManager.tsx` | 341 | bare `<button type="button">` | `{t("provenanceSiteManager.retrySites")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `provenance-sites/ProvenanceSiteManager.tsx` | 430 | `.button-link` | `{t("provenanceSiteManager.openDetails")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `record/ParentPickerFlow.tsx` | 458 | computed `{               cuttingsSourceTab === "plants"              ` | `{t("picker.cuttingsPlantsTab")}` | **primary** | Computed class uses explicit `button--primary` when active/primary |
| `record/ParentPickerFlow.tsx` | 473 | computed `{               cuttingsSourceTab === "lots"                ` | `{t("picker.cuttingsLotsTab")}` | **primary** | Computed class uses explicit `button--primary` when active/primary |
| `record/ParentPickerFlow.tsx` | 583 | bare `<button type="button">` | `{selectedItems.length <= 1 ? t("picker.journalOpenOne") : t("picker.jo` | **primary** | Primary confirmation, creation, or progression action |
| `record/ParentPickerFlow.tsx` | 593 | bare `<button type="button">` | `{t("picker.moveContinue", { count: selectedItems.length })}` | **primary** | Primary confirmation, creation, or progression action |
| `saved-views/SavedViews.tsx` | 252 | bare `<button type="button">` | `{t("savedViews.retrySavedViews")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `schedule/ScheduleCalendar.tsx` | 133 | bare `<button type="button">` | `{t("scheduleCalendar.addActivity")}` | **primary** | Primary confirmation, creation, or progression action |
| `schedule/ScheduleScreen.tsx` | 201 | bare `<button type="button">` | `{t("scheduleScreen.reloadCurrentActivity")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `schedule/ScheduleScreen.tsx` | 1035 | bare `<button type="button">` | `{t("scheduleScreen.retrySchedule")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `schedule/ScheduleScreen.tsx` | 1095 | bare `<button type="button">` | `{t("scheduleScreen.previous")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `schedule/ScheduleScreen.tsx` | 1108 | bare `<button type="button">` | `{t("scheduleScreen.next")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `schedule/ScheduleTargetPicker.tsx` | 89 | bare `<button type="button">` | `{t("scheduleTargetPicker.retryRecords")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `seed-lots/SeedLotScreen.tsx` | 1625 | bare `<button type="button">` | `{t("seedLotScreen.retry")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `seed-lots/SeedLotScreen.tsx` | 2900 | bare `<button type="button">` | `{t("seedLotScreen.retryOrderContext")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `seed-lots/SeedLotScreen.tsx` | 782 | `.button-link` | `{t("seedLotScreen.startSowing")}` | **primary** | Primary confirmation, creation, or progression action |
| `settings/ApiTokensPanel.tsx` | 205 | bare `<button type="button">` | `{copied ? t("apiTokensPanel.copied") : t("apiTokensPanel.copy")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `settings/CommonNamesLanguagePanel.tsx` | 148 | bare `<button type="button">` | `{applying ? t("commonNamesLanguage.applying") : t("commonNamesLanguage` | **primary** | Primary confirmation, creation, or progression action |
| `shell/WorkbenchShell.tsx` | 916 | bare `<button type="button">` | `{t("workbenchShell.more")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `shell/demo/DemoExperience.tsx` | 198 | computed `{`demo-tour__dot${                   index === stepIndex    ` | `))} {currentStep.body} {currentStep.hint} {t("demoExperience.skipTour"` | **neutral** | Computed class styled by component/container |
| `shell/demo/DemoExperience.tsx` | 253 | bare `<button type="button">` | `{t("demoExperience.exploreFreely")}` | **primary** | Primary confirmation, creation, or progression action |
| `shell/demo/DemoExperience.tsx` | 258 | bare `<button type="button">` | `{t("demoExperience.next")}` | **primary** | Primary confirmation, creation, or progression action |
| `sowings/GerminationSection.tsx` | 216 | bare `<button type="button">` | `{t("germinationSection.retry")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `sowings/GerminationSection.tsx` | 319 | bare `<button type="button">` | `{t("germinationSection.addObservation")}` | **primary** | Primary confirmation, creation, or progression action |
| `sowings/GerminationSection.tsx` | 560 | bare `<button type="button">` | `{aligning ? t("germinationSection.aligning") : t("germinationSection.a` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `sowings/GerminationSection.tsx` | 610 | bare `<button type="button">` | `{saving ? t("germinationSection.deleting") : t("germinationSection.del` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `sowings/SowingScreen.tsx` | 1362 | bare `<button type="button">` | `{t("sowingScreen.retry")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `sowings/SowingScreen.tsx` | 2363 | bare `<button type="button">` | `{t("sowingScreen.retryDetail")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `sowings/SowingScreen.tsx` | 705 | `.button-link` | `{t("sowingScreen.createPlant")}` | **primary** | Primary confirmation, creation, or progression action |
| `sowings/SowingScreen.tsx` | 711 | `.button-link` | `{t("sowingScreen.recordGermination")}` | **primary** | Primary record header action when no plant can be created yet |
| `species-distribution/SpeciesDistributionScreen.tsx` | 135 | bare `<button type="button">` | `{t("speciesDistributionScreen.retrySelectedIdentity")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `species-distribution/SpeciesDistributionScreen.tsx` | 531 | bare `<button type="button">` | `{t("speciesDistributionScreen.retryIdentities")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `suppliers/SupplierScreen.tsx` | 1420 | bare `<button type="button">` | `{t("supplierScreen.retrySupplier")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `suppliers/SupplierScreen.tsx` | 1579 | bare `<button type="button">` | `{t("supplierScreen.retryDirectory")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `taxonomy/IdentityTaxonomyPanel.tsx` | 584 | bare `<button type="button">` | `{t("identityTaxonomyPanel.confirmTaxonomyLink")}` | **primary** | Primary confirmation, creation, or progression action |
| `taxonomy/TaxonomyScreen.tsx` | 396 | bare `<button type="button">` | `{state.view === "tree" ? t("taxonomyScreen.represented") : t("taxonomy` | **neutral** | Toggle, tab, radio, or chip styled by its container |
| `taxonomy/TaxonomyScreen.tsx` | 413 | bare `<button type="button">` | `{data.source_available ? t("taxonomyScreen.needsReview") : t("taxonomy` | **neutral** | Toggle, tab, radio, or chip styled by its container |
| `taxonomy/TaxonomyScreen.tsx` | 462 | bare `<button type="button">` | `{t("taxonomyScreen.expandAll")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `taxonomy/TaxonomyScreen.tsx` | 475 | bare `<button type="button">` | `{t("taxonomyScreen.collapseAll")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `taxonomy/TaxonomyScreen.tsx` | 533 | bare `<button type="button">` | `{t("taxonomyScreen.reviewLinks")}` | **primary** | Primary confirmation, creation, or progression action |
| `taxonomy/TaxonomyScreen.tsx` | 564 | bare `<button type="button">` | `{identity.common_name ? `${identity.common_name} · ` : ""} {representa` | **neutral** | Toggle, tab, radio, or chip styled by its container |
| `taxonomy/TaxonomyScreen.tsx` | 720 | bare `<button type="button">` | `{node.taxon.scientific_name}{" "} {node.taxon.rank}` | **neutral** | Contextual non-primary action |
| `ui-pages/Cuttings/CuttingDetails.tsx` | 617 | bare `<button type="button">` | `{t("cuttingDetails.newAttempt")}` | **primary** | Primary confirmation, creation, or progression action |
| `ui-pages/Cuttings/CuttingDetails.tsx` | 2057 | bare `<button type="button">` | `{t("cuttingDetails.establishPlantOrGroup")}` | **primary** | Primary confirmation, creation, or progression action |
| `ui-pages/Cuttings/CuttingDetails.tsx` | 2066 | bare `<button type="button">` | `{t("cuttingDetails.logRootingObservation")}` | **neutral** | Secondary navigation, retry, dismiss, or non-primary action |
| `ui-pages/Cuttings/Cuttings.tsx` | 336 | `.button-link` | `{t("cuttings.takeOrAddCuttings")}` | **primary** | Primary confirmation, creation, or progression action |
| `ui-pages/Enrichment/Enrichment.tsx` | 1040 | bare `<button type="button">` | `{busy ? t("panel.photoAdding") : t("panel.photoAdd")}` | **primary** | Primary confirmation, creation, or progression action |
| `ui-pages/Enrichment/Enrichment.tsx` | 1236 | bare `<button type="button">` | `{selectedIds.size > 0 ? t("page.runSelected", { count: selectedIds.siz` | **primary** | Primary confirmation, creation, or progression action |
