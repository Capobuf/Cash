# Riferimenti UI da shadcn Blocks e shadcn Studio

Ricognizione del 29/11/2026 su <https://ui.shadcn.com/blocks> e <https://shadcnstudio.com/blocks>.
Obiettivo: prendere schemi di layout già pronti per Cash, senza disegnarli da zero.

## Stato attuale di Cash (da codice)

- `components.json`: stile `base-nova` (Base UI), colori neutral, icone lucide.
- Shell: `components/Layout.tsx` usa già `Sidebar` + `SidebarInset` con un header sticky (titolo, backup, badge).
- Le viste usano `Card`, `DataTable`, `ChartContainer` (recharts), `Empty`.
- Mancano componenti ufficiali utili: `breadcrumb`, `toggle-group`, `pagination`, `avatar`, `popover`, `command`, `calendar`/`date-picker`, `kbd`, `button-group`, `hover-card`.

## Licenze: cosa si può usare

| Fonte | Etichetta | Accesso |
|---|---|---|
| shadcn Blocks (ufficiale) | — | Gratis, MIT, `npx shadcn add <nome>` |
| shadcn Studio | **Free** | Gratis, `npx shadcn add <nome>` |
| shadcn Studio | **Basic** / **Pro** | A pagamento (pricing: Basic $149, Pro $249, una tantum) |

Da shadcn Studio usare solo i blocchi **Free**. I Basic/Pro servono come riferimento visivo, non da copiare.
shadcn Studio offre la variante Base UI dei blocchi (le anteprime stanno sotto `/preview/blocks/base/...`), quindi è compatibile con `base-nova`.

## Blocchi ufficiali shadcn utili

| Blocco | Cosa contiene | Dove serve in Cash |
|---|---|---|
| `dashboard-01` | Sidebar + 4 KPI card con badge trend (+12,5%), area chart con selettore periodo (3 mesi / 30 gg / 7 gg), tabella con tab e "Customize Columns" | **Panoramica** e **Panoramica finanziaria**: schema KPI → grafico → tabella |
| `sidebar-07` | Sidebar che collassa a sole icone | Shell: più spazio alle tabelle di Preventivi e Movimenti |
| `sidebar-08` | Sidebar "inset" con navigazione secondaria | Shell: gruppo "Spese" (Riepilogo / Movimenti / Categorie) |
| `sidebar-16` | Sidebar con header sticky di sito | Alternativa se si vuole una barra in alto con ricerca |
| `sidebar-03` / `sidebar-05` | Sottomenu (anche collassabili) | Voci annidate già presenti (Spese, Impostazioni) |

Gli altri blocchi ufficiali (login, signup) non servono: Cash è un'app desktop locale senza login.

## Blocchi shadcn Studio — gratuiti e adottabili

| Blocco | Cosa contiene | Dove serve in Cash |
|---|---|---|
| `dashboard-shell-01` (Free) | Sidebar con gruppi e badge contatore, header con breadcrumb, 3 KPI con icona + variazione "than last week", card "Total Earning" con lista e progress bar, anello obiettivo (donut) | **Panoramica**: KPI con icona, progress verso obiettivo annuo/riserva fiscale; breadcrumb nell'header |
| `file-upload-01…06` (Free) | Dropzone di file in 6 varianti | **Import movimenti bancari** (`BankAccountsImportCard`) e import template catalogo |

## Blocchi shadcn Studio — solo come riferimento (Basic/Pro)

| Blocco | Idea da riprendere | Dove |
|---|---|---|
| `dashboard-shell-10` (Pro) | Header con ricerca + notifiche; KPI con icona colorata; donut con legenda e barra di distribuzione | **Spese · Riepilogo**: ripartizione per categoria (già c'è `ExpenseCategoryChart`) |
| `statistics-component-13` (Basic) | KPI finanziari (ricavi, costi, fatture aperte, accantonamento tasse) con stato colorato "On track / At risk" | **Panoramica finanziaria**: riserva fiscale, costi pianificati |
| `datatable-advanced-01` (Pro) | Riga di KPI sopra la tabella, barra filtri (ricerca, Filter, Views, Columns, Export), stato con badge + azione (Retry/Resume), importo con netto sotto, paginazione | **Spese · Movimenti** e **Preventivi**: badge stato + azione rapida, importo lordo/netto |
| `widget-component-22` (Pro) | Lista integrazioni con icona, descrizione e switch | **Impostazioni → Integrazioni** (FIC, OpenRouteService) |
| `empty-state-01` (Pro) | Card con metrica a zero e riquadro tratteggiato "nessun dato" | Stati vuoti dei grafici (si ottiene già con il componente ufficiale `Empty`) |
| `form-layout-*` (Basic), `account-settings-*` (Pro), `multi-step-form-*` (Pro) | Form a sezioni, impostazioni a schede, wizard | `ProfileEditor`, `SettingsView`, `FicWizard` |

## Schema proposto (solo componenti ufficiali + blocchi Free)

1. **Shell** — da `sidebar-07` (collasso a icone) + `breadcrumb` nell'header esistente (come `dashboard-shell-01`). Il gruppo Spese come sottomenu (`sidebar-03`).
2. **Panoramica / Panoramica finanziaria** — layout di `dashboard-01`: riga di 3–4 KPI con badge trend, poi grafico con `toggle-group` per il periodo, poi tabella.
3. **Spese · Movimenti / Preventivi** — `DataTable` esistente + barra strumenti (ricerca, filtro, colonne, export) e `pagination`, badge di stato coerenti (ispirazione `datatable-advanced-01`).
4. **Import** — dropzone da `file-upload-0x` (Free).
5. **Impostazioni → Integrazioni** — righe con `item` + `switch` (componenti ufficiali già presenti), sul modello di `widget-component-22`.

## Comandi

```powershell
npx shadcn add dashboard-01
```

```powershell
npx shadcn add sidebar-07
```

```powershell
npx shadcn add breadcrumb toggle-group pagination
```

I blocchi Free di shadcn Studio si installano con il comando mostrato nella pagina del blocco (`npx shadcn add dashboard-shell-01`, `npx shadcn add file-upload-01`); il registry `@shadcn-studio` va configurato in `components.json` secondo la loro "CLI Documentation" — non verificato qui.

Nota: `npx shadcn add` di un blocco crea file nuovi (es. `app-sidebar.tsx`, `section-cards.tsx`) e può sovrascrivere componenti in `components/ui`; eseguirlo su un branch e controllare il diff.

## Applicato (29/11/2026)

| Intervento | Ispirazione | File |
|---|---|---|
| Paginazione su Movimenti, Clienti e Regole (prima disattivata per evitare la doppia ricerca): Movimenti da ~26.000 px a ~2.500 px di altezza | `datatable-advanced-01`, `datatable-filtering-01` | `ui/data-table.tsx` (prop `searchable`) |
| `StatCard` unica per i KPI di Panoramica, Panoramica finanziaria e Riepilogo spese, con icona a tono (`default` / `primary` / `destructive`) | `statistics-component-13`, `dashboard-shell-10` | `components/StatCard.tsx` |
| Movimenti: filtri nella testata della tabella, barra di selezione solo con righe selezionate, azioni nel menu "…", descrizioni a 2 righe | `datatable-advanced-01` | `views/BankMovementsView.tsx` |
| Breadcrumb nell'intestazione (sezione › Spese) | `dashboard-shell-01` | `components/Layout.tsx`, `ui/breadcrumb.tsx` (ufficiale) |
| Categorie in griglia a muratura con azioni a icona; il motivo del blocco eliminazione va nel tooltip | `widget-component-22` | `views/BankCategoriesView.tsx`, `components/IconAction.tsx` |
| Panoramica finanziaria a schede (Flussi · Andamento e clienti · Fisco e fonti · Dettagli e documenti), barra schede fissa in alto: da ~7.700 px a ~2.000 px | `empty-state-07` (tab Overview/Details) | `components/FinancialOverviewDashboard.tsx` |
| Barra "Come si ripartisce l'incassato" (uscite + ancora da versare + disponibilità), mostrata solo se tutte le parti sono note e non negative | `statistics-component-19` | `components/BreakdownBar.tsx` |
| Importa dai conti: una scheda per conto con banca e formato, movimenti importati, periodi mancanti in rosso, "Scarica il prossimo file dal … a oggi" evidenziato, periodi importati e ultimo import in fondo | `widget-component-24` | `components/BankAccounts.tsx` |
| Riepilogo import (Fineco/Revolut): conteggi in una `Table` (etichetta, numero, importo), periodo con `FieldSet`; Impostazioni → Conti bancari come elenco con icona e `IconAction` (il motivo del blocco eliminazione nel tooltip) | `widget-component-22` | `components/BankAccounts.tsx` |
| Movimenti: filtri Conto e Tipo (Uscite/Entrate/Tutti) nella stessa barra di ricerca e categorie, "Mostra tutti" come filtro rimovibile, colonna Conto | `datatable-advanced-01` | `views/BankMovementsView.tsx` |
| Panoramica: avanzamento reale verso l'obiettivo (emesso e incassato da Fatture in Cloud), capacità con barra dei giorni, preventivi recenti come elenco cliccabile, scheda "Da incassare" con le scadute | `statistics-component-15`, `dashboard-shell-01`, `widget-component-20` | `views/DashboardView.tsx` |
| Singolo preventivo: totali in una barra compatta agganciata al fondo (prezzo scelto in evidenza, resa con badge sopra/sotto obiettivo in formato italiano, tempo coerente sotto il tempo); icona matita sul titolo del contenitore iniziale | `order-summary-01`, `checkout-page-01`, `shopping-cart-01` | `components/Analysis.tsx`, `quotes/QuoteLayoutEditor.tsx` |
| Singolo preventivo: Data, Profilo, Cliente, Sede principale e Provvigione come griglia di proprietà senza card (etichetta piccola sopra, controllo senza bordo finché non ci passi sopra); barra totali opaca con fondo pieno sotto, così le righe non si vedono scorrere sotto | shadcnblocks `issue-detail2` (Pro, solo riferimento) | `views/QuotesView.tsx`, `components/Analysis.tsx` |
| Catalogo: template in `DataTable` (ordinamento per colonna, paginazione, colonne configurabili) al posto dell'elenco espandibile: da ~3.100 px a ~1.360 px con 58 template; ricerca, filtri e azioni in una sola barra; il clic sulla riga apre l'anteprima in un pannello laterale con le opzioni delle varianti affiancate | shadcnblocks `project-list3`, `project-list4`, `product-quick-view6` (Pro, solo riferimento), `compare-products1` (Free) | `views/CatalogView.tsx`, `catalog/TemplatePreview.tsx` |
| Panoramica: capacità cliente in giornate lavorative del profilo più ore (`137g 2h 24m`); il totale in ore resta nel suggerimento | — | `views/DashboardView.tsx`, `lib/format.ts` |

Non fatto: trascinamento del file sull'import (`file-upload-03`). L'import passa dalla finestra di dialogo del processo principale; per accettare un file trascinato servirebbe un nuovo canale IPC nel preload.
