# Guida all'utilizzo

Cash unisce la **preventivazione interna** alla lettura dei costi dell'attività. Questa guida segue le voci della navigazione laterale. Per preparare il primo archivio, consulta prima la [configurazione iniziale](configurazione-iniziale.md).

> Tutte le immagini usano dati dimostrativi, non clienti, conti o fatture reali.

## Panoramica

La pagina **Panoramica** riassume il contesto economico dell'anno selezionato: valore orario obiettivo, fatturato obiettivo, stima del netto fiscale, capacità lavorativa e preventivi recenti.

![Panoramica e preventivi recenti](images/screenshots/dashboard.webp)

Il valore orario è un **riferimento derivato dal profilo annuale**, non una tariffa imposta dall'app. Se non è disponibile, verifica di aver configurato e confermato il profilo in **Impostazioni → Profili annuali**.

Usa il selettore **Anno** nella barra laterale per passare al periodo che vuoi consultare.

## Preventivi

### Creare e compilare

1. Apri **Preventivi** e seleziona **Nuovo preventivo**.
2. Imposta data e profilo annuale; associa il cliente e la sede principale quando disponibili.
3. In **Lavoro da eseguire**, scrivi il nome della prossima attività e premi **Invio** o **Aggiungi riga**. Puoi lasciare durata e spesa vuote e quantificarle in seguito. Sono disponibili anche **Trasferta**, **Spesa**, **Riga generica** e **Da template**.
4. Modifica nome, durata e importo direttamente nelle celle. Espandi una voce per consultarne le sottovoci e scegliere le varianti; le trasferte mantengono il dialogo con percorso e parametri.
5. Inserisci il **Prezzo scelto** nella riga: l'**Analisi economica**, accanto o sotto la tabella secondo la larghezza della finestra, aggiorna subito il totale durante un input valido.

Il pulsante **+** di una riga permette di inserire il lavoro successivo in quel punto. La ricerca dei template considera anche nomi delle voci, descrizioni delle attività e opzioni di variante.

![Elenco dei preventivi](images/screenshots/quotes-list.webp)

![Preventivo con attività, prezzi e riepilogo economico](images/screenshots/quote-detail.webp)

L'analisi distingue tra:

- **Valore teorico:** riferimento calcolato dai tempi, dai costi e dai parametri disponibili.
- **Prezzo scelto:** importo che decidi di attribuire alle voci del preventivo.
- **Resa prevista e scostamento:** indicatori per confrontare la decisione con l'obiettivo orario.
- **Tempo e spese:** grandezze complessive considerate nell'analisi.

Non è obbligatorio completare tutte le sottovoci per assegnare un prezzo scelto; il riferimento teorico dipende invece dai dati effettivamente disponibili. I preventivi sono uno spazio di lavoro interno, senza un flusso commerciale obbligatorio.

### Rinominare un preventivo

Il titolo predefinito è **Cliente - Preventivo #N**, oppure **Preventivo #N** se manca il cliente. Usa il pulsante con la matita **Rinomina preventivo** accanto al titolo per inserire un nome personalizzato: lo stesso nome compare nell'elenco, nel dettaglio e nella Panoramica e rimane anche cambiando cliente.

Nel dialogo, **Ripristina titolo automatico** torna al nome basato su cliente e numero correnti. Anche salvare il campo vuoto ripristina il titolo automatico. La rinomina non cambia il numero progressivo, le voci, i prezzi o le descrizioni esportate in Fatture in Cloud.

### Organizzare le voci in contenitori

Con **Nuovo contenitore** scegli il nome e crea il gruppo in un solo passaggio. Usa **Aggiungi → Aggiungi riga** oppure **Aggiungi → Da template** per inserirvi il lavoro. I contenitori sono facoltativi, servono solo a organizzare le voci e non cambiano prezzi o totali.

Usa la maniglia per spostare una voce dentro un contenitore, fra le sue voci, in un altro contenitore o fuori. Puoi anche riordinare i contenitori insieme alle voci indipendenti. Da tastiera, porta il focus sulla maniglia e premi **Spazio**, usa le **frecce** e conferma con **Spazio**; **Esc** annulla lo spostamento.

Eliminando un contenitore, le sue voci restano nel preventivo nello stesso ordine e nella stessa posizione relativa. L'export segue l'ordine visibile; i contenitori non creano righe Fatture in Cloud e non attivano automaticamente il raggruppamento delle righe esportate.

### Calcolare una trasferta

Aggiungi una sottovoce di tipo **Trasferta** e compila partenza, destinazione, veicolo, occorrenze e indicazione **Andata e ritorno**.

Nei selettori delle trasferte, nome, indirizzo disponibile e cliente associato distinguono le sedi omonime. La **Sede principale** separa le sedi del cliente selezionato dalle altre sedi senza cliente; resta disponibile la creazione contestuale di una sede con il pulsante **+**.

![Modifica di una trasferta](images/screenshots/quote-travel-dialog.webp)

Con OpenRouteService configurato e coordinate valide, **Calcola percorso** propone distanza e tempo. I valori possono essere inseriti anche manualmente e non vengono sovrascritti senza le conferme previste dalla schermata. Puoi rappresentare spostamenti distinti creando più trasferte, ad esempio una visita e un successivo viaggio per recuperare materiale.

### Esportare verso Fatture in Cloud

Con l'integrazione attiva, usa **Esporta FIC** dal preventivo e segui la procedura per selezionare il cliente e controllare le righe da inviare. La funzione richiede la configurazione descritta nella [guida alle integrazioni](configurazione-iniziale.md#5-integrazioni-facoltative).

L'esportazione non trasforma automaticamente ogni sottovoce o spesa interna in una riga autonoma. Controlla il riepilogo prima dell'invio e verifica su Fatture in Cloud l'esito di eventuali tentativi incerti.

## Catalogo

Il **Catalogo** evita di ricostruire ogni volta le stesse attività.

- **Template:** gruppi di voci di lavoro riutilizzabili; puoi cercarli, crearli e inserirli in un preventivo.
- **Elementi singoli:** attività, spese e trasferte da riprendere nei preventivi.

![Catalogo dei template](images/screenshots/catalog.webp)

![Elementi singoli riutilizzabili](images/screenshots/catalog-items.webp)

È disponibile anche l'importazione dei template nel formato JSON previsto dall'applicazione. Non confonderla con l'importazione dei movimenti bancari, che utilizza XLSX e CSV.

## Clienti

La pagina **Clienti** visualizza l'anagrafica ottenuta dall'azienda **Fatture in Cloud collegata**. Quando la connessione è attiva puoi consultare i clienti e gestire i riferimenti di sede conservati in Cash.

![Pagina Clienti quando Fatture in Cloud non è attivo](images/screenshots/clients-offline.webp)

L'immagine mostra intenzionalmente lo **stato senza integrazione**: la pagina non offre una rubrica locale alternativa completa. I riferimenti cliente presenti nei preventivi e le sedi già salvate non equivalgono a un'anagrafica live aggiornata.

## Panoramica finanziaria

Questa pagina combina il profilo economico con i dati amministrativi acquisiti da Fatture in Cloud e le uscite registrate in Cash.

![KPI finanziari e flussi su uno snapshot dimostrativo offline](images/screenshots/financial-overview.webp)

Gli indicatori comprendono, quando i dati sono disponibili, fatturato emesso, incassato, importi da incassare, uscite e disponibilità stimata. Le visualizzazioni permettono di esaminare flussi, andamento mensile e distribuzione dei clienti.

![Andamenti mensili e analisi dei clienti](images/screenshots/financial-charts.webp)

**Come aggiornare i dati:** configura Fatture in Cloud in **Impostazioni → Integrazioni**, poi usa **Aggiorna dati Fatture in Cloud**. Non si tratta di una sincronizzazione continua. Se il collegamento non è disponibile, rimane consultabile l'ultimo snapshot acquisito, con indicazione della sua data.

Per alcune stime fiscali puoi inserire il totale annuale indicato dal commercialista attraverso **Modifica** nella relativa card. Usa questa correzione solo se conosci il dato di riferimento; la [schermata di dettaglio](images/screenshots/financial-tax-total-dialog.webp) spiega quali importi includere ed escludere per evitare doppi conteggi.

Le stime mostrate non sostituiscono il rendiconto contabile né il parere del consulente fiscale.

## Spese

La sezione **Spese** comprende **Riepilogo**, **Movimenti** e **Categorie**.

### Importare i movimenti

Ogni movimento appartiene a un conto, creato in **Impostazioni → Conti bancari** scegliendo la banca: Fineco o Revolut (vedi [Configurazione iniziale → Conti bancari](configurazione-iniziale.md#conti-bancari)). In **Spese → Movimenti** ogni conto mostra:

- i **periodi importati**, cioè la copertura: i giorni per cui hai confermato di aver importato l'estratto completo;
- le eventuali **lacune** fra un periodo e l'altro;
- la data da cui **scaricare il prossimo file**, fino a oggi: l'inizio della prima lacuna oppure l'ultimo giorno coperto, incluso, perché quel giorno poteva essere ancora incompleto al momento dell'esportazione;
- la data dell'**ultimo import riuscito** e l'avviso sui movimenti non definitivi rimasti fuori.

Esempio: con i periodi 01/02–10/02 e 15/02–20/02 manca 11/02–14/02, e Cash propone di esportare dal 11/02 a oggi. Se il conto è coperto fino al 20/02 senza lacune, propone dal 20/02 a oggi. La copertura non dipende dalla data dell'ultima spesa: per un conto con movimenti importati prima di questa versione il periodo non è noto, e Cash lo dice finché non importi un estratto indicandone il periodo.

![Elenco e importazione dei movimenti](images/screenshots/bank-movements.webp)

Per importare seleziona **Importa file** sul conto e scegli l'estratto esportato dalla banca, completo e senza filtri:

- **Fineco, file XLSX:** il foglio Movimenti con il periodo dichiarato nell'intestazione. La data del movimento è `Data_Operazione`; si importano solo i movimenti contabilizzati.
- **Revolut, file CSV:** il file esportato dall'app, con l'intestazione originale. La data è quella di completamento, l'importo è al netto della commissione, solo in EUR; si importano solo i movimenti completati. Il periodo è proposto dal nome del file: se lo hai rinominato, indicalo tu.

Cash mostra un solo riepilogo, in tabella: movimenti nel file, già presenti, nuovi da importare (divisi in uscite ed entrate, con il totale) e non definitivi esclusi; sotto, il periodo esportato. Confermi una volta; **Importazione completata** compare solo quando l'archivio è salvato. Se annulli, o se il salvataggio non riesce, Cash lo dice e la copertura non avanza come salvata. Dopo l'import puoi mostrare **solo i nuovi movimenti** per categorizzarli, e tornare a tutti con **Mostra tutti**.

Le esportazioni **sovrapposte** sono normali: puoi importare lo stesso periodo o lo stesso file più volte. I movimenti già importati da file sullo stesso conto sono riconosciuti e restano come li hai classificati; quelli nuovi, anche se cadono in un periodo già coperto, vengono importati. Il confronto avviene solo con i movimenti importati da file in quel conto: le spese inserite a mano o importate da una versione precedente senza riferimento al file non vengono confrontate. Se ti ritrovi dei doppioni, elimina i movimenti del conto e reimporta gli estratti. I giorni con movimenti **non ancora contabilizzati** (Fineco) o non completati (Revolut) entrano con un import successivo: per questo conviene riscaricare dall'ultimo giorno coperto.

Se il file non è della banca del conto, manca l'intestazione o contiene date, importi o valute non supportati, l'import si ferma indicando il problema; nessun movimento viene salvato. I movimenti sono disponibili nei rispettivi anni senza ripetere l'importazione cambiando il selettore **Anno**.

### Correggere una spesa

Dalla pagina **Movimenti** puoi cercare, filtrare per categoria, **conto** e **tipo** (Uscite, Entrate o Tutti; di norma Uscite), creare una spesa manuale, modificarla e gestire le categorie associate. Gli importi hanno il segno: negativi le uscite, positivi le entrate. È possibile selezionare più movimenti per operazioni di categorizzazione. La descrizione originale del file resta memorizzata anche se modifichi quella mostrata.

Le entrate restano consultabili e categorizzabili, ma non sono spese: non entrano nel riepilogo delle uscite né negli incassi di Fatture in Cloud.

![Modifica di un movimento e assegnazione delle categorie](images/screenshots/bank-movement-dialog.webp)

Il comando **Ignora nei conteggi** esclude un movimento dalle analisi senza richiedere di eliminarlo dall'archivio. È utile, per esempio, per movimenti che non vuoi includere nei totali economici.

### Categorie e regole automatiche

In **Spese → Categorie** puoi creare categorie, sottocategorie e **regole automatiche** basate sul testo delle descrizioni bancarie.

![Gerarchia delle categorie e sottocategorie](images/screenshots/bank-categories.webp)

Dopo aver assegnato manualmente una spesa, puoi utilizzare **Crea regola** per riconoscere movimenti con descrizioni simili. Le regole valgono per le spese presenti e future di tutti gli anni; modificarle aggiorna le assegnazioni automatiche.

Puoi anche **ignorare una categoria nei conteggi**, escludendo le spese interessate. Una spesa assegnata a più categorie non viene sommata più volte nel totale generale.

### Riepilogo delle uscite

Apri **Spese → Riepilogo** per controllare il totale delle spese incluse, quante sono categorizzate e come si distribuiscono fra categorie e sottocategorie. Il grafico a flussi aiuta a individuare rapidamente le aree di costo più significative.

![Riepilogo e flussi delle spese](images/screenshots/bank-summary.webp)

## Archivio, backup e aggiornamenti

- Controlla lo stato **Salvato**, in alto a destra, prima di chiudere l'app o cambiare archivio. Accanto compare un avviso solo quando i dati richiedono attenzione.
- **Impostazioni → Dati e backup** raccoglie tutto il resto: archivio in uso, apertura di un altro archivio, copia di recupero, backup, cronologia, ripristino e diagnostica.
- In **Impostazioni → Applicazione** trovi le informazioni sulla versione e sugli aggiornamenti disponibili per la modalità di esecuzione.

Quando una nuova versione di Cash apre un archivio creato da una versione precedente, lo aggiorna in automatico dopo averne creato una copia di sicurezza verificata; se l'aggiornamento non riesce, l'archivio resta com'era. Per i dettagli vedi [Configurazione iniziale → Dati e backup](configurazione-iniziale.md#6-dati-e-backup).

## Un flusso pratico

Per un nuovo incarico: controlla il profilo dell'anno, crea il preventivo, aggiungi le attività previste, calcola le trasferte e valuta **quanto chiedere rispetto a quanto spenderai**. Dopo aver svolto il lavoro, consulta periodicamente i movimenti bancari e, se lo utilizzi, aggiorna lo snapshot Fatture in Cloud per capire come stanno andando incassi e costi.

Cash serve soprattutto a questo: **rendere esplicite decisioni economiche che altrimenti resterebbero soltanto nella testa di chi lavora**.
