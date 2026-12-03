# Architettura di persistenza, migrazione e backup

Principio: **Cash amministra il database, l'utente amministra i propri dati.**
Questo documento registra le decisioni prese nella revisione della persistenza
(branch `develop`, dicembre 2026) e le garanzie che ne derivano.

## Versioni distinte

| Concetto                   | Dove                                                        | Cambia quando                                                |
| -------------------------- | ----------------------------------------------------------- | ------------------------------------------------------------ |
| Versione dell'applicazione | `package.json`                                              | a ogni release                                               |
| Schema fisico SQLite       | `PRAGMA user_version` (`STORAGE_VERSION`)                   | solo quando cambiano tabelle o colonne                       |
| Modello dati               | `archive_metadata.schemaVersion` (`CURRENT_SCHEMA_VERSION`) | solo quando cambia il significato dei dati                   |
| Identità e stato           | `documentId`, `revision`, `updatedAt`                       | identità alla creazione; revisione e data a ogni salvataggio |

Una nuova release non migra il database se `STORAGE_VERSION` non cambia.
Release distribuite: v0.1.0–v0.1.1 → storage 1 / schema 11; v0.1.2–v0.1.7 →
storage 2 / schema 12; v0.1.8 → storage 7 / schema 13.

## Decisioni

### D1 — Un coordinatore, moduli specializzati

`src/native/database-manager.ts` è l'unico punto di coordinamento: tiene
l'archivio attivo, lo stato del ciclo di vita e il lock delle operazioni
esclusive. I moduli restano specializzati:

- `persistence.ts`: I/O SQLite (apertura, salvataggio, verifica, ripristino);
- `sqlite-migrations.ts`: migrazioni sequenziali;
- `safety-copies.ts`: copie di sicurezza locali, quarantena, copie storiche;
- `backups.ts`: catalogo, backup ordinari e manuali, rotazione;
- `diagnostics.ts`: classificazione degli errori, log locale, report.

Stati del ciclo di vita: `initializing`, `no-archive`, `opening`, `migrating`,
`ready`, `saving`, `restoring`, `read-only`, `recoverable-error`,
`blocking-error`. Lo stato della protezione (backup) è separato.

Operazioni esclusive (una alla volta): apertura/migrazione/creazione,
ripristino, verifica di un file di backup. Il salvataggio è rifiutato durante
un ripristino; il backup non parte durante un'operazione esclusiva o una
richiesta di chiusura; l'installazione di un aggiornamento è rifiutata durante
un'operazione esclusiva e con modifiche non salvate, salvataggi o backup in
corso (`DatabaseManager.conflict`). La chiusura della finestra è sospesa
finché un'operazione esclusiva è in corso.

Il renderer riceve solo lo stato (`cash:database:changed`, `DatabaseState`:
fase, operazione, errore) e invoca operazioni di alto livello; la gestione
fisica dei file resta nel processo principale.

### D2 — Migrazione transazionale sul file, non su copia di lavoro

Valutate due strategie:

- **Copia di lavoro + sostituzione del file**: su Windows la sostituzione di un
  file aperto fallisce, `-wal`/`-shm` vanno gestiti a parte e `rename` sopra un
  file esistente non offre garanzie documentate di atomicità e durabilità
  dopo un'interruzione di corrente.
- **Transazione SQLite sul file** (scelta): tutti i passi, il `user_version` e
  le verifiche avvengono in un'unica transazione `IMMEDIATE`. SQLite garantisce
  che, dopo un crash o un'interruzione, il file torni allo stato precedente
  (journal/WAL). Nessuna sostituzione di file.

Sequenza: percorso completo verificato → integrità → spazio libero (almeno il
doppio del file) → copia di sicurezza verificata (obbligatoria) → passi in
ordine → `integrity_check`, `foreign_key_check`, validazione del modello →
invariante: nessuna tabella preesistente perde o guadagna righe → `COMMIT`.
In caso di errore: `ROLLBACK`, archivio originale intatto, copia di sicurezza
conservata, errore `MIGRATION_FAILED` con la catena completa delle cause,
evento nel log. L'archivio non viene aperto in scrittura.

### D3 — Salvataggio indipendente dai backup

Prima: ogni salvataggio copiava l'intero database (`.backup.sqlite`) dentro la
transazione di scrittura; se la copia falliva, il salvataggio falliva.

Ora ogni salvataggio è una transazione SQLite atomica e durevole
(`journal_mode=WAL`, `synchronous=FULL`, token di concorrenza). La copia per
singolo salvataggio è sostituita da un **punto di ripristino di sessione**:
prima del primo salvataggio dopo l'apertura (e poi al massimo ogni 24 ore)
Cash crea una copia di sicurezza verificata dello stato su disco, fuori dalla
transazione. Se la copia fallisce il salvataggio prosegue e la protezione
segnala il problema.

Garanzie di recuperabilità risultanti:

1. un salvataggio interrotto non altera lo stato precedente (SQLite);
2. lo stato all'apertura della sessione è sempre recuperabile localmente
   (sostituisce «Ripristina versione precedente», che annullava un solo
   salvataggio automatico);
3. i backup ordinari proteggono le modifiche salvate secondo la frequenza
   configurata, anche fuori dal disco dell'archivio;
4. migrazioni e ripristini richiedono una copia di sicurezza verificata: se
   non riesce, l'operazione non parte.

### D4 — Catalogo unico delle copie

| Tipologia                                           | Dove                                                                                                 | Rotazione                                                                         |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Automatica                                          | destinazione backup, `Cash-Backups/<installazione>/<archivio>/`                                      | conserva le N più recenti verificate (configurabile, predefinito 10)              |
| Manuale («Crea backup ora», nome `…-manual.sqlite`) | come sopra                                                                                           | mai eliminata automaticamente                                                     |
| Sicurezza (sessione, migrazione, ripristino)        | accanto all'archivio, `Cash-Sicurezza/<nome archivio>/`                                              | per motivo: conserva sempre le 5 più recenti e tutte quelle con meno di 30 giorni |
| Copie storiche (release precedenti)                 | accanto all'archivio (`.backup.sqlite`, `.schema-v*`, `.prima-ripristino.*`, `.backup-conservato.*`) | mai eliminate automaticamente                                                     |
| Quarantena                                          | `Cash-Sicurezza/<nome archivio>/quarantena-<data>/`                                                  | mai eliminata automaticamente                                                     |
| Copie di recupero esportate                         | scelte dall'utente                                                                                   | fuori dal catalogo                                                                |

Classificazione (non più valido/non valido): `ready` (utilizzabile),
`needs-migration` (integra, da migrare), `migratable` (migrazione verificata su
copia temporanea), `newer` (richiede Cash più recente), `unsupported`
(migrazione non disponibile), `unavailable` (temporaneamente non leggibile),
`damaged`, `pending` (verifica non ancora completata). Le verifiche aprono
l'originale in sola lettura; la migrazione di prova avviene su una copia
temporanea.

Le copie danneggiate, sconosciute o non verificate non vengono mai eliminate.

### D5 — Ripristino unico

Un solo flusso (cronologia o file esterno), disponibile anche quando
l'archivio non si apre:

1. copia del file scelto in area temporanea, confronto SHA-256, migrazione
   della sola copia se necessaria, verifica completa;
2. destinazione: l'archivio attivo; se non è aperto, l'ultimo archivio usato;
   solo su installazione pulita `Cash.sqlite` nella cartella dati. Cash non
   sposta più un archivio esistente nella cartella predefinita;
3. archivio corrente leggibile → copia di sicurezza verificata obbligatoria e
   sostituzione transazionale del contenuto;
4. archivio corrente non apribile (danneggiato, estraneo, schema più recente,
   migrazione fallita) → il file e i suoi `-wal`/`-shm` vengono spostati in
   quarantena, poi la copia verificata viene pubblicata con creazione
   esclusiva (`link`), senza sovrascrivere nulla;
5. verifica finale prima di rendere operativo l'archivio.

Identità: il contenuto ripristinato mantiene l'identità della copia e riceve
una revisione **maggiore** di ogni revisione nota (archivio corrente e copie
nel catalogo), con `updatedAt` aggiornato. Così una coppia
(archivio, revisione) non indica mai due contenuti diversi e la
deduplicazione dei backup confronta anche `updatedAt`.

### D6 — Diagnostica

Errori specifici: `DB_BUSY`, `DB_CORRUPT`, `SCHEMA_NEWER`,
`SCHEMA_UNSUPPORTED`, `MIGRATION_FAILED`, `BACKUP_FAILED`,
`BACKUP_UNAVAILABLE`, `RESTORE_FAILED`, `DISK_FULL`, `PERMISSION_DENIED`,
`CONFLICT`, `ROLLBACK_FAILED`. I dettagli conservano la catena completa delle
cause (messaggio, codice SQLite/sistema, `cause` annidate).

Log locale `logs/database.log` (JSON per riga, rotazione a 512 KB, un file
precedente): timestamp, id operazione, versione app, schema, fase, codici,
cause, esito del rollback, recuperabilità. Nessun contenuto dei dati; i
percorsi sono anonimizzati. «Copia informazioni diagnostiche» ed «Esporta
report» usano lo stesso testo anonimizzato.

## Interfaccia

`Impostazioni → Dati e backup` sostituisce le schede Archivio e Backup:
Dati dell'applicazione, Protezione dei dati (Crea backup ora, Ripristina
dati), Configurazione backup, Manutenzione e diagnostica (chiusa), Cronologia e
ripristino. La cronologia mostra solo data e ora, tipo e disponibilità. La
barra superiore mantiene lo stato del salvataggio e l'avviso «Backup da
verificare»; il menu «Archivio» e il comando «Ripristina versione precedente»
sono stati rimossi.

## Verifica

- `tests/fixtures/releases/`: archivi e backup generati dalle release
  distribuite v0.1.1, v0.1.7 e v0.1.8 (`scripts/generate-release-fixtures.mjs`, che
  esegue il codice di ciascun tag in un worktree temporaneo).
- `npm run test:compatibility`: riproduzioni dei problemi dell'audit e
  compatibilità con le release; passo bloccante in entrambi i workflow, prima
  della pubblicazione.
- Lo smoke SQLite in Electron, nell'eseguibile portabile e in quello
  installato apre e migra anche l'archivio di v0.1.7.

## Limiti noti

- Il punto di ripristino di sessione non protegge contro la perdita del disco:
  serve una destinazione di backup esterna o sincronizzata.
- Tra lo spostamento in quarantena e la pubblicazione della copia ripristinata
  esiste un breve intervallo senza archivio attivo: se Cash si interrompe lì,
  all'avvio non trova l'archivio e propone il ripristino; quarantena e backup
  di origine restano intatti.
