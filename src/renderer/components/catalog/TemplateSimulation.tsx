import { useState } from 'react';
import type { Site, Template, Vehicle } from '../../../domain/model';
import { emptyAnswers } from '../../../domain/template-steps';
import { Field, FieldLabel } from '@/components/ui/field';
import { SearchableSelect } from '@/components/ui/selection-field';
import { siteOptions } from '@/lib/site-options';
import {
  configure,
  TemplateConfigurator,
  type SharedTravel,
  type TravelEnv,
} from '../quotes/TemplateConfigurator';

/** Tries the unsaved draft with the quote configurator: nothing is stored. */
export function TemplateSimulation({
  template,
  sites,
  vehicles,
  settings,
}: {
  template: Template;
  sites: Site[];
  vehicles: Vehicle[];
  settings: TravelEnv['settings'];
}) {
  const [answers, setAnswers] = useState(emptyAnswers);
  // A trial main site only: there is no quote, client or hourly profile here.
  const [mainSiteId, setMainSiteId] = useState('');
  const [shared, setShared] = useState<SharedTravel>({
    siteId: '',
    vehicleId: settings.defaultVehicleId ?? '',
  });
  const env: TravelEnv = {
    sites,
    vehicles,
    settings,
    mainSiteId: mainSiteId || undefined,
  };
  const config = configure(template, answers, env, shared);
  return (
    <section
      aria-label="Simulazione"
      data-template-simulation
      className="min-h-0 flex-1 space-y-4 overflow-auto rounded-lg border py-3"
    >
      <p className="px-3 text-sm text-muted-foreground">
        Prova le risposte sul template così com’è ora, anche se non salvato.
        Nulla viene salvato e nessun preventivo cambia. Il prezzo consigliato
        compare nel preventivo, con il suo profilo orario.
      </p>
      {config.leaves.some((leaf) => leaf.step.kind === 'travel') ? (
        <Field className="max-w-md px-3">
          <FieldLabel htmlFor="simulation-main-site">
            Sede principale del preventivo (prova)
          </FieldLabel>
          <SearchableSelect
            id="simulation-main-site"
            value={mainSiteId}
            onValueChange={setMainSiteId}
            options={[{ value: '', label: 'Nessuna' }, ...siteOptions(sites)]}
          />
        </Field>
      ) : null}
      <TemplateConfigurator
        source={template}
        config={config}
        answers={answers}
        onAnswersChange={setAnswers}
        shared={shared}
        onSharedChange={setShared}
        env={env}
        problems={config.problems()}
        disabled={false}
      />
    </section>
  );
}
