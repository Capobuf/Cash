import { useState } from 'react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import type { OrsCredential } from './integration-status';

/**
 * The key of this computer. Its presence comes from a local read; only
 * «Verifica connessione» contacts the service, after saving a new key.
 */
export function OpenRouteServiceKeyForm({ ors }: { ors: OrsCredential }) {
  const [apiKey, setApiKey] = useState('');
  return (
    <div className="flex flex-col gap-4">
      <Field>
        <FieldLabel htmlFor="ors-key">API key</FieldLabel>
        <div className="flex flex-wrap gap-2">
          <Input
            id="ors-key"
            type="password"
            autoComplete="off"
            className="min-w-60 flex-1"
            value={apiKey}
            onChange={(event) => setApiKey(event.target.value)}
            placeholder={
              ors.hasKey
                ? 'Chiave salvata: inserisci per sostituirla'
                : 'Inserisci la API key'
            }
          />
          <Button
            onClick={() =>
              void ors.verify(apiKey).then((saved) => {
                if (saved) setApiKey('');
              })
            }
            disabled={ors.busy || (!ors.hasKey && !apiKey.trim())}
          >
            {ors.busy ? <Spinner aria-hidden="true" /> : null}
            {ors.busy ? 'Verifica…' : 'Verifica connessione'}
          </Button>
        </div>
        <FieldDescription>
          {ors.readError
            ? 'La chiave salvata non è leggibile: inseriscine una nuova per sostituirla.'
            : ors.hasKey
              ? 'Una chiave è salvata solo su questa postazione. La verifica salva l’eventuale nuova chiave e poi contatta il servizio.'
              : 'La chiave viene salvata solo su questa postazione, poi Cash verifica la connessione.'}
        </FieldDescription>
      </Field>
      {ors.outcome ? (
        <Alert variant={ors.outcome.ok ? 'default' : 'destructive'}>
          <AlertTitle>
            {ors.outcome.ok
              ? 'Connessione verificata'
              : ors.readError
                ? 'Lettura della chiave non riuscita'
                : 'Verifica non riuscita'}
          </AlertTitle>
          <AlertDescription>{ors.outcome.message}</AlertDescription>
        </Alert>
      ) : null}
    </div>
  );
}
