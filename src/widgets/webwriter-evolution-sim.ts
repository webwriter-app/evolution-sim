import { checkFileSize } from "@webwriter/widget/messages/shared";
import { LitElementWw, computed } from "@webwriter/lit";
import { jsonData } from "@webwriter/lit/data";
import { localizer } from "@webwriter/lit/localize";
import { Permissions } from "@webwriter/lit/permissions";
import { css, nothing } from "lit";
// @ts-ignore The Lit localization CLI emits the locale index as JavaScript.
import { sourceLocale, targetLocales } from "../../localization/generated/locale-codes.js";
import "@webwriter/lit/shoelace.css";
import { customElement, state } from "lit/decorators.js";
import { SimulationRunView } from "../components/simulation-run-view";
import { SimulationCreationDialog } from "../components/simulation-creation-dialog";
import { html } from "@lit-labs/signals";
import { provide } from "@lit/context";
import {
  createSimulationStore,
  simulationStoreContext,
} from "../components/simulation-store";
import {
  ConfigurationChangeEvent,
  DEFAULT_SIMULATION_CONFIGURATION,
  SimulationConfiguration,
  SimulationPreConfigurationAside,
} from "../components/simulation-pre-configuration-aside";
import { SimulationInitOptions } from "../model/simulation/simulation.worker";
import { DEFAULT_MUTATION_RATE } from "../model/simulation/constants";
import { deepEqual } from "../model/deep";
import { hasValue } from "../model/type-guards";
import { createHistoryTable, historyTableToCsv } from "../model/history-table";
import { parseConfigurationFile } from "../model/configuration-file";

/**
 * Agent-based simulation of natural selection: creatures on a grid search for
 * food, reproduce asexually and pass two mutating genes (vision range, energy
 * capacity) to their children. Learners run, step and reset it, place or
 * remove creatures and food, inspect a creature's genes and ancestry, and
 * chart the population, food and allele shares. It has no attributes and no
 * authored content: configure it only through its data block, and put the
 * scenario and tasks around it as text and task widgets.
 *
 * @data {schemas/configuration.schema.json} - The starting world, the mutation rate, the values learners may change, and the charts.
 * @fires {CustomEvent<SimulationConfiguration>} configuration-change - Fired when the configuration is changed in the configuration dialog or when a new simulation is created with **New**. `detail` holds the new configuration.
 */
@customElement("webwriter-evolution-sim")
export class WebwriterEvolutionSim extends LitElementWw {
  static readonly scopedElements = {
    "simulation-run-view": SimulationRunView,
    "simulation-pre-configuration-aside": SimulationPreConfigurationAside,
    "simulation-creation-dialog": SimulationCreationDialog,
  };

  static readonly styles = css`
    :host {
      display: block;
      width: 100%;
      min-width: min(300px, 100%);
      max-width: 2100px;
      min-height: 14rem;
      color: var(--ww-text-color, inherit);
      font-family: var(--ww-font-family, inherit);
      border: solid 1px var(--sl-color-neutral-300);
      border-radius: var(--sl-border-radius-medium);
      box-sizing: border-box;
      overflow: hidden;
    }

    #configuration {
      width: min(30rem, calc(100% - 2rem));
      max-height: 85%;
      box-sizing: border-box;
    }

    #configuration form {
      text-align: end;
    }

    #root {
      display: flex;
      flex-direction: column;
      container-type: inline-size;
    }

    @media print {
      :host {
        break-inside: avoid;
        max-width: none;
      }

      #configuration {
        display: none;
      }
    }
  `;


  get options() {
    return {
      importConfiguration: { type: "file" as const, accept: ".json", label: { _: "Import JSON", de: "JSON importieren" } },
      exportHistoryCsv: { type: "button" as const, label: { _: "Export CSV", de: "CSV exportieren" } },
      exportConfiguration: { type: "button" as const, label: { _: "Export JSON", de: "JSON exportieren" } },
      configureSimulation: {
        type: "button" as const,
        label: this.msg("Configure simulation"),
      },
    };
  }

  // The labels of the actions are computed with `msg`, so the editor reads them again after a language change.
  protected override readonly localize = localizer(this, {
    sourceLocale,
    targetLocales,
    load: (locale) => import(`../../localization/generated/${locale}.ts`),
    prefer: { bn: "bn-BD", de: "de-DE", es: "es-ES", fa: "fa-IR", fr: "fr-FR", no: "nb", pt: "pt-PT" },
    drawer: true,
  });
  protected readonly msg = this.localize.msg;
  readonly #permissions = new Permissions(this);
  readonly #data = jsonData<{ configuration?: SimulationConfiguration }>(this, {
    defaults: {},
  });

  /** @internal */
  @provide({ context: simulationStoreContext })
  private accessor simulationStore = createSimulationStore();

  readonly signals = {
    /** Number of creatures alive in the current tick; 0 before the simulation has started. Not stored in the document. */
    population: { signal: computed(() => this.simulationStore.currentActiveSimulationData.get()?.snapshot.agents.length ?? 0), shape: "number", label: "Population" },
    /**
     * The run so far: one row for the start, each tick, and each creature or
     * food source that a learner places or removes (with the same tick), in
     * the columns `tick`, `population`, `food_sources`,
     * `available_food_sources` (ready to eat), `mean_vision_range` and
     * `mean_energy_capacity` (null while no creature is alive). It starts again
     * with every new or reset simulation and is not stored in the document;
     * the `text/csv` export holds the same table.
     */
    history: { signal: computed(() => createHistoryTable(Array.from(this.simulationStore.simulationHistory))), shape: "table", label: "History" },
  };

  private lastInitializedInitOptions: SimulationInitOptions | null = null;

  @state()
  private accessor isNewSimulationDialogOpen = false;

  /** Opens the configuration dialog, in editing mode only (the editor's "Configure simulation" action). */
  configureSimulation() {
    const dialog = this.renderRoot.querySelector<HTMLDialogElement>("#configuration");
    if (dialog && !dialog.open) dialog.showModal();
  }

  /**
   * Reads a `.json` file in the format of the data block
   * (`{"configuration": {...}}`) and returns a function that stores it in the
   * data block. Throws if the file is not a complete configuration with values
   * in range.
   */
  async importConfiguration([file]: File[]) {
    await checkFileSize(this, file);
    let configuration: SimulationConfiguration;
    try {
      configuration = parseConfigurationFile(await file.text());
    } catch {
      throw new Error(this.msg("This is not a valid simulation configuration file."));
    }
    return () => this.saveConfiguration(configuration);
  }

  /** Returns the current configuration as the file `evolution-simulation.json` (`{"configuration": {...}}`). */
  exportConfiguration() {
    return new File(
      [JSON.stringify({ configuration: this.simulationConfiguration }, null, 2)],
      "evolution-simulation.json",
      { type: "application/json" },
    );
  }

  /** Returns the history table of the current simulation as the file `evolution-history.csv`. */
  exportHistoryCsv() {
    return new File(
      [historyTableToCsv(this.signals.history.signal.get())],
      "evolution-history.csv",
      { type: "text/csv" },
    );
  }

  private get simulationConfiguration(): SimulationConfiguration {
    const { configuration } = this.#data.get();
    if (!configuration?.initOptions || !configuration?.graphs) {
      return DEFAULT_SIMULATION_CONFIGURATION;
    }
    // A required initOptions entry without a value takes its default, as an omitted mutationRate does.
    const { initOptions } = configuration;
    const defaults = DEFAULT_SIMULATION_CONFIGURATION.initOptions;
    const required = ["seed", "worldSize", "initialAgentsAmount", "initialFoodSourcesAmount"] as const;
    const missing = required.filter((key) => !hasValue(initOptions[key]?.value));
    if (missing.length === 0) return configuration;
    return {
      ...configuration,
      initOptions: {
        ...initOptions,
        ...Object.fromEntries(missing.map((key) => [key, defaults[key]])),
      },
    };
  }

  private saveConfiguration(configuration: SimulationConfiguration) {
    this.#data.set({ configuration });
  }

  private getSimulationInitOptions(): SimulationInitOptions {
    const { initOptions } = this.simulationConfiguration;
    const worldSize = initOptions.worldSize.value;

    return {
      seed: initOptions.seed.value,
      worldSize: {
        x: worldSize.x,
        y: worldSize.y,
      },
      initialAgentsAmount: initOptions.initialAgentsAmount.value,
      initialFoodSourcesAmount: initOptions.initialFoodSourcesAmount.value,
      mutationRate: initOptions.mutationRate?.value ?? DEFAULT_MUTATION_RATE,
    };
  }

  private initializeSimulationFromConfiguration({ force = false } = {}) {
    const initOptions = this.getSimulationInitOptions();

    if (!force && deepEqual(initOptions, this.lastInitializedInitOptions)) {
      return;
    }

    this.lastInitializedInitOptions = initOptions;
    this.simulationStore.initializeNewSimulation(initOptions);
  }

  firstUpdated() {
    this.initializeSimulationFromConfiguration();
  }

  connectedCallback() {
    super.connectedCallback();
    if (this.hasUpdated && !hasValue(this.lastInitializedInitOptions)) {
      this.initializeSimulationFromConfiguration();
    }
  }

  disconnectedCallback() {
    super.disconnectedCallback();

    queueMicrotask(() => {
      if (!this.isConnected) {
        this.simulationStore.dispose();
        this.lastInitializedInitOptions = null;
      }
    });
  }

  updated() {
    this.initializeSimulationFromConfiguration();
  }

  render() {
    return html`
      <div id="root">
        <simulation-creation-dialog
          .simulationConfiguration=${this.simulationConfiguration}
          .open=${this.isNewSimulationDialogOpen}
          @configuration-change="${(e: ConfigurationChangeEvent) => {
            this.saveConfiguration(e.detail);
            this.isNewSimulationDialogOpen = false;
            this.initializeSimulationFromConfiguration({ force: true });
          }}"
          @dialog-close=${() => {
            this.isNewSimulationDialogOpen = false;
          }}
        ></simulation-creation-dialog>

        <simulation-run-view
          .configuration=${this.simulationConfiguration}
          @open-new-simulation-dialog=${() => {
            this.isNewSimulationDialogOpen = true;
          }}
        ></simulation-run-view>

        ${
          this.#permissions.editing
            ? html`<dialog id="configuration" aria-label=${this.msg("Configuration")}>
                <form method="dialog"><button>${this.msg("Close")}</button></form>
                <simulation-pre-configuration-aside
                  .configuration=${this.simulationConfiguration}
                  @configuration-change=${(e: ConfigurationChangeEvent) => this.saveConfiguration(e.detail)}
                ></simulation-pre-configuration-aside>
              </dialog>`
            : nothing
        }
      </div>
    `;
  }
}
