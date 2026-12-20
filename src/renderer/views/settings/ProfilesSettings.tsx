import { Copy, MoreHorizontal, Plus } from 'lucide-react';
import { useState } from 'react';
import {
  createManualProfile,
  type CashDocument,
  type EconomicProfile,
} from '../../../domain/model';
import { ProfileEditor } from '@/components/ProfileEditor';
import { ficTaxProfileYear } from '@/components/integrations/FicWizard';
import {
  SettingsPageFrame,
  SettingsPageHeader,
  SettingsStatus,
  type SettingsTone,
} from '@/components/settings/SettingsLayout';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from '@/components/ui/empty';
import { Field, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { eur } from '@/lib/format';
import type { AppState } from '../../state';
import type { DeleteTarget } from '../../types';

/** The profile's state as the domain defines it: nothing like «attivo». */
export function profileStatus(
  profile: EconomicProfile,
  doc: CashDocument,
): { label: string; tone: SettingsTone; imported: boolean } {
  const imported =
    ficTaxProfileYear(doc.settings.fic.taxProfile?.acquiredAt) === profile.year;
  return {
    imported,
    tone: profile.confirmed ? 'success' : 'warning',
    label: profile.confirmed
      ? 'Confermato'
      : imported
        ? 'Da completare'
        : 'Da verificare',
  };
}

/** Impostazioni → Profili annuali: the list, or one profile's editor. */
export function ProfilesSettings({
  doc,
  appState,
  profileId,
  onOpenProfile,
  onCopyProfile,
  requestDelete,
}: {
  doc: CashDocument;
  appState: AppState;
  profileId?: string;
  onOpenProfile: (id?: string) => void;
  onCopyProfile: (id: string) => void;
  requestDelete: (target: DeleteTarget) => void;
}) {
  const [newProfileOpen, setNewProfileOpen] = useState(false);
  const profile = doc.profiles.find((entry) => entry.id === profileId);
  const createProfile = (year: number) => {
    if (
      !Number.isInteger(year) ||
      doc.profiles.some((entry) => entry.year === year)
    ) {
      appState.setError({
        code: 'CONFLICT',
        field: 'profile.year',
        message: `Non è possibile creare il profilo ${year}.`,
        action: 'Verifica che l’anno sia valido e non esista già.',
      });
      return;
    }
    const created = createManualProfile(year);
    if (!appState.mutate((document) => document.profiles.unshift(created)))
      return;
    setNewProfileOpen(false);
    onOpenProfile(created.id);
  };
  const newProfile = (
    <Button onClick={() => setNewProfileOpen(true)}>
      <Plus />
      Nuovo profilo
    </Button>
  );

  const content = profile ? (
    (() => {
      const status = profileStatus(profile, doc);
      return (
        <SettingsPageFrame width="wide">
          <SettingsPageHeader
            back={{
              label: 'Profili annuali',
              onClick: () => onOpenProfile(undefined),
            }}
            title={`Profilo ${profile.year}`}
            status={
              <>
                <SettingsStatus tone={status.tone}>
                  {status.label}
                </SettingsStatus>
                {status.imported ? (
                  <SettingsStatus tone="neutral">
                    Da Fatture in Cloud
                  </SettingsStatus>
                ) : null}
              </>
            }
            description={
              status.imported
                ? 'Regime e redditività sono collegati a Fatture in Cloud. Configura qui aliquota e massimale INPS per ogni anno.'
                : `Revisione ${profile.revision}. Le modifiche creano una nuova revisione e richiedono una nuova conferma.`
            }
            actions={
              <Button
                variant="outline"
                onClick={() => onCopyProfile(profile.id)}
              >
                <Copy />
                Copia per nuovo anno
              </Button>
            }
          />
          <ProfileEditor
            key={profile.id}
            profile={profile}
            doc={doc}
            appState={appState}
          />
        </SettingsPageFrame>
      );
    })()
  ) : (
    <SettingsPageFrame>
      <SettingsPageHeader
        title="Profili annuali"
        description="Obiettivi, capacità e fiscalità di ogni anno, condivisi da preventivazione e analisi finanziaria."
        actions={newProfile}
      />
      {doc.profiles.length ? (
        <ul className="flex flex-wrap justify-center gap-4">
          {[...doc.profiles]
            .sort((a, b) => b.year - a.year)
            .map((entry) => (
              <ProfileCard
                key={entry.id}
                profile={entry}
                doc={doc}
                onOpen={() => onOpenProfile(entry.id)}
                onCopy={() => onCopyProfile(entry.id)}
                onDelete={() =>
                  requestDelete({
                    kind: 'profile',
                    id: entry.id,
                    label: `Profilo ${entry.year}`,
                  })
                }
              />
            ))}
        </ul>
      ) : (
        <Empty className="border border-dashed">
          <EmptyHeader>
            <EmptyTitle>Nessun profilo annuale</EmptyTitle>
            <EmptyDescription>
              Crea un profilo per calcolare il valore medio da generare in un
              anno.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>{newProfile}</EmptyContent>
        </Empty>
      )}
    </SettingsPageFrame>
  );

  return (
    <>
      {content}
      <Dialog open={newProfileOpen} onOpenChange={setNewProfileOpen}>
        <DialogContent>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              createProfile(
                Number(new FormData(event.currentTarget).get('year')),
              );
            }}
            className="contents"
          >
            <DialogHeader>
              <DialogTitle>Nuovo profilo annuale</DialogTitle>
              <DialogDescription>
                Il profilo nasce Da verificare e non abilita proiezioni fiscali
                finché non viene confermato.
              </DialogDescription>
            </DialogHeader>
            <Field>
              <FieldLabel htmlFor="new-profile-year">Anno</FieldLabel>
              <Input
                id="new-profile-year"
                name="year"
                type="number"
                defaultValue={new Date().getFullYear()}
                min={2000}
                max={2200}
                autoFocus
                required
              />
            </Field>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setNewProfileOpen(false)}
              >
                Annulla
              </Button>
              <Button type="submit">Crea profilo</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Opens through a stretched button; the overflow menu stays a separate control. */
function ProfileCard({
  profile,
  doc,
  onOpen,
  onCopy,
  onDelete,
}: {
  profile: EconomicProfile;
  doc: CashDocument;
  onOpen: () => void;
  onCopy: () => void;
  onDelete: () => void;
}) {
  const status = profileStatus(profile, doc);
  return (
    <li className="relative flex w-full min-w-0 flex-col gap-3 rounded-xl sm:w-60 bg-card p-4 text-sm shadow-sm ring-1 ring-border transition-colors has-[[data-slot=profile-open]:focus-visible]:ring-2 has-[[data-slot=profile-open]:focus-visible]:ring-ring has-[[data-slot=profile-open]:hover]:bg-muted/40 motion-reduce:transition-none">
      <div className="flex items-start justify-between gap-2">
        <button
          type="button"
          data-slot="profile-open"
          aria-label={`Apri profilo ${profile.year}`}
          onClick={onOpen}
          className="text-left text-3xl leading-none font-semibold tracking-tight tabular-nums outline-none after:absolute after:inset-0 after:rounded-xl"
        >
          {profile.year}
        </button>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                className="relative z-10 -mt-1 -mr-1"
                aria-label={`Azioni profilo ${profile.year}`}
              />
            }
          >
            <MoreHorizontal />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={onCopy}>
              Copia per nuovo anno
            </DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onClick={onDelete}>
              Elimina
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <div className="flex flex-wrap gap-1.5">
        <SettingsStatus tone={status.tone}>{status.label}</SettingsStatus>
        {status.imported ? (
          <SettingsStatus tone="neutral">Da Fatture in Cloud</SettingsStatus>
        ) : null}
      </div>
      <dl className="grid gap-1 text-[13px] text-muted-foreground">
        <div className="flex justify-between gap-2">
          <dt>Netto mensile desiderato</dt>
          <dd className="text-foreground tabular-nums">
            {Number(profile.desiredMonthlyNet) > 0
              ? eur(profile.desiredMonthlyNet)
              : 'Non indicato'}
          </dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt>Revisione</dt>
          <dd className="text-foreground tabular-nums">{profile.revision}</dd>
        </div>
      </dl>
    </li>
  );
}
