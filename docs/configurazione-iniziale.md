# Configurazione iniziale

Questa guida prepara Cash per calcolare preventivi e leggere i costi dell'attività. **Fatture in Cloud e OpenRouteService sono facoltativi**: puoi iniziare da profili, costi e preventivi locali.

## 1. Archivio e anno

Crea o apri un archivio `.sqlite` su disco locale come indicato nella [guida all'installazione](installazione.md). In alto a sinistra trovi il selettore **Anno**, usato per consultare i dati e le analisi relativi all'anno scelto.

Non collocare il database attivo in una cartella sincronizzata: per Google Drive o servizi simili configura il backup in seguito.

## 2. Profilo annuale

Apri **Impostazioni → Profili annuali** e scegli **Nuovo profilo**, oppure aprine uno esistente. I profili permettono di stimare quanto devi fatturare e quante ore puoi dedicare ai clienti.

![Elenco dei profili annuali](images/screenshots/settings-profiles.webp)

All'interno di un profilo sono presenti quattro sezioni:

- **Obiettivi:** fatturato da raggiungere e spese specifiche annue previste.
- **Capacità lavorativa:** ore giornaliere, percentuale di tempo dedicabile ai clienti, ferie, imprevisti e festività.
- **Fiscalità:** regime e parametri per le proiezioni, come redditività e contributi INPS.
- **Anteprima:** riepilogo della stima economica e del valore orario obiettivo.

![Capacità lavorativa di un profilo annuale](images/screenshots/settings-capacity.webp)

![Parametri fiscali di un profilo annuale](images/screenshots/settings-profile-detail.webp)

**Conferma il profilo** dopo aver verificato i parametri: le proiezioni richiedono un profilo confermato e calcolabile. Una modifica genera una nuova revisione da verificare. Puoi copiare un profilo per preparare un altro anno, ma controlla nuovamente i valori, soprattutto quelli fiscali.

I risultati fiscali sono **stime**, non un sostituto del prospetto del commercialista. Anche i parametri precompilati vanno verificati per l'anno di riferimento.

## 3. Costi, veicoli e sedi

Apri **Impostazioni → Costi, trasferte e altre sedi**.

### Costi aziendali

Nella scheda **Costi aziendali**, inserisci i costi ricorrenti necessari alla tua attività: software, servizi cloud, studio, telefonia e altre voci pertinenti. L'interfaccia mostra gli importi mensili e il relativo totale annuale.

![Elenco dei costi aziendali](images/screenshots/settings-resources.webp)

### Veicoli

Nella scheda **Veicoli**, aggiungi i mezzi utilizzati nelle trasferte e configura i parametri effettivamente richiesti dalla scheda, tra cui alimentazione, consumo, percorrenza e costi del veicolo.

![Veicoli utilizzati nelle trasferte](images/screenshots/settings-vehicles.webp)

Puoi indicare un veicolo predefinito per le nuove trasferte. **Evita di duplicare** assicurazione, bollo e manutenzione nei costi aziendali se li stai già considerando nei costi del veicolo.

### Sedi

Nella scheda **Sedi**, registra i luoghi di partenza e le destinazioni ricorrenti. Le sedi possono essere associate ai riferimenti cliente; sono informazioni salvate in Cash, non modifiche in tempo reale all'anagrafica Fatture in Cloud.

![Sedi e riferimenti associati ai clienti](images/screenshots/settings-sites.webp)

Per calcolare una rotta tramite OpenRouteService servono coordinate valide per partenza e destinazione. Se necessario, puoi comunque inserire manualmente distanza e durata della trasferta.

### Conti bancari

In **Impostazioni → Conti bancari** crea un conto per ogni banca da cui importi i movimenti, scegliendo solo la banca: **Fineco** (estratto XLSX) o **Revolut** (estratto CSV). Il conto prende il nome della banca, quindi c'è al massimo un conto per banca. Sono gli unici formati supportati e non serve configurare colonne o tracciati. Un conto che arriva da una versione precedente senza banca mostra il suo vecchio nome e **Banca da scegliere**: sceglila prima di importare, i suoi movimenti restano invariati e il conto prende il nome della banca. L'importazione si fa da **Spese → Movimenti** ([Utilizzo → Importare i movimenti](utilizzo.md#importare-i-movimenti)).

## 4. Pianificazione e carburante

In **Impostazioni → Pianificazione** inserisci il territorio di riferimento MIMIT per il prezzo del carburante. Il tipo di carburante del veicolo determina la modalità prevista per il dato utilizzato.

![Impostazione del territorio per il carburante](images/screenshots/settings-planning.webp)

Il prezzo e il costo di una trasferta dipendono dai parametri disponibili: verifica i dati del mezzo e l'eventuale risultato prima di usarlo in un preventivo.

## 5. Integrazioni facoltative

Le integrazioni si trovano in **Impostazioni → Integrazioni**.

### Fatture in Cloud

Per collegare Fatture in Cloud:

1. Apri la scheda **Fatture in Cloud** e avvia la configurazione.
2. Inserisci il **Client ID** richiesto dalla procedura.
3. Genera e inserisci un **token manuale** con i permessi indicati nell'interfaccia.
4. Verifica il token e scegli l'azienda da collegare.
5. Seleziona il prodotto Fatture in Cloud con nome esatto **Consulenza**, richiesto dalla procedura, e conferma l'attivazione.

![Configurazione Fatture in Cloud, mostrata senza collegamento attivo](images/screenshots/settings-integrations.webp)

Il Client ID e il token della postazione non sono dati da inserire nelle guide o condividere. Il token viene memorizzato localmente nella postazione; per altre postazioni la configurazione può dover essere ripetuta.

Con il collegamento attivo, Cash può consultare i clienti dell'azienda, aggiornare i dati amministrativi per l'analisi e inviare un preventivo tramite l'azione **Esporta FIC**. L'aggiornamento della panoramica finanziaria è un'azione esplicita, non una sincronizzazione continua.

La configurazione può rendere disponibili alcuni dati fiscali dell'azienda. Verifica comunque le impostazioni annuali e i valori INPS.

### OpenRouteService

Nella scheda **OpenRouteService**:

1. Inserisci la tua **API key**.
2. Seleziona **Verifica connessione**.
3. Verifica l'esito prima di calcolare percorsi nei preventivi.

La chiave viene conservata solo su questa postazione. In una trasferta puoi chiedere il calcolo di distanza e tempo da due sedi con coordinate oppure utilizzare valori manuali.

## 6. Dati e backup

Apri **Impostazioni → Dati e backup**: è l'unico punto in cui gestisci archivio, backup e ripristino.

![Stato e configurazione dei backup](images/screenshots/settings-backup.webp)

1. In **Configurazione backup** scegli la **cartella di destinazione**.
2. Abilita **Backup automatico** se vuoi copie periodiche e seleziona **Frequenza** e **Backup automatici conservati** (10 per impostazione predefinita).
3. In **Protezione dei dati** usa **Crea backup ora** e controlla che lo stato indichi **Dati protetti**.
4. In **Cronologia e ripristino** verifica le copie o ripristinane una.

Ogni copia viene verificata prima di essere considerata valida. La rotazione elimina soltanto i backup **automatici** verificati oltre il numero impostato: i backup creati con **Crea backup ora**, le copie di sicurezza e i file che Cash non riconosce non vengono mai eliminati. I backup automatici funzionano **mentre Cash è aperto**: non sostituiscono un servizio di backup del computer sempre attivo.

Oltre ai backup, Cash conserva da solo alcune **copie di sicurezza** accanto all'archivio, nella cartella `Cash-Sicurezza`: una all'inizio di ogni sessione di lavoro (al primo salvataggio, poi al massimo una ogni 24 ore), una prima di ogni aggiornamento dei dati a una nuova versione di Cash e una prima di ogni ripristino. Per ciascun tipo restano le 5 più recenti e tutte quelle degli ultimi 30 giorni. Il salvataggio non dipende da queste copie: se una copia non si può creare, Cash salva comunque e lo segnala in **Dati e backup**.

![Cronologia dei backup e azioni di ripristino](images/screenshots/settings-backup-history.webp)

La **Cronologia e ripristino** mostra data e ora, tipo (automatico, manuale, sicurezza, copia precedente) e disponibilità di ogni copia. Una copia creata da una versione precedente di Cash risulta **Disponibile, sarà aggiornata al ripristino**: l'aggiornamento avviene solo su una copia temporanea, mai sul file originale. Le copie che richiedono una versione più recente di Cash, danneggiate o temporaneamente non raggiungibili restano in elenco e non vengono eliminate.

**Google Drive:** puoi scegliere una cartella locale sincronizzata dal client Google Drive come destinazione dei backup. Non è un collegamento API diretto a Drive. Controlla che i file siano stati effettivamente sincronizzati prima di considerare sicura anche la copia remota. Non sincronizzare il database SQLite attivo.

Se la destinazione non è più disponibile, seleziona o ricrea la cartella dagli avvisi in **Dati e backup** prima di riprovare.

### Ripristinare i dati

Usa **Ripristina dati** (oppure **Ripristina** su una riga della cronologia). Puoi scegliere una copia della cronologia o un file `.sqlite` qualsiasi. Il ripristino è disponibile anche quando l'archivio non si apre: in quel caso il pulsante si trova nella schermata iniziale.

- Cash verifica la copia e, se serve, la aggiorna su una copia temporanea; il file scelto non viene modificato.
- I dati vengono ripristinati **nell'archivio in uso**, che non viene spostato. Se nessun archivio è aperto, Cash usa l'ultimo archivio utilizzato; solo su un'installazione nuova crea `%APPDATA%\cash-desktop\Cash.sqlite`.
- Prima di sostituire i dati Cash crea una copia di sicurezza di quelli attuali. Un archivio che non si apre viene spostato, con i suoi file `-wal` e `-shm`, in una cartella `quarantena-…` dentro `Cash-Sicurezza`: non viene mai eliminato.
- Se ci sono modifiche non salvate, Cash chiede prima se salvarle, esportarne una copia di recupero o scartarle.
- Credenziali Fatture in Cloud e OpenRouteService e preferenze della postazione restano invariate.

### Manutenzione e diagnostica

La sezione, chiusa per impostazione predefinita, permette di **verificare un file di backup** senza ripristinarlo, di **copiare le informazioni diagnostiche** e di **esportare un rapporto diagnostico** da inviare all'assistenza. Il rapporto contiene versioni, stati e gli ultimi eventi del database, senza dati dell'archivio, credenziali, nomi di file o il nome dell'utente di Windows.

## 7. Verifica finale

Prima di iniziare un preventivo controlla di avere:

- un profilo annuale **confermato**, con obiettivi e capacità realistici;
- costi aziendali inseriti senza duplicazioni;
- veicoli e sedi, se prevedi trasferte;
- un backup verificato.

Le integrazioni possono essere attivate anche successivamente. Prosegui con la [guida all'utilizzo](utilizzo.md).
