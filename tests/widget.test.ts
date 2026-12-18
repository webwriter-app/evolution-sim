/// <reference types="mocha" />
import "mocha/mocha.js";
import { assert } from "chai";
import { getMochaConfig } from "@webwriter/build/test";
import { hasShape } from "@webwriter/widget";
import "../src/widgets/webwriter-evolution-sim";
import snippet from "../snippets/island-evolution.html";
import configurationFixture from "./fixtures/configuration.json";
import { parseConfigurationFile } from "../src/model/configuration-file";
import { dataBlockOf, deepQuery, setEditMode, until } from "./helpers";

mocha.setup(getMochaConfig());

describe("<webwriter-evolution-sim>", function () {
  this.timeout(30000);
  let widget: any;

  const root = () => widget.shadowRoot as ShadowRoot;
  const runView = () => root()?.querySelector("simulation-run-view") as any;
  const controls = () => runView()?.shadowRoot?.querySelector("simulation-controls-bar");
  const dataBlock = () => widget.querySelector(':scope > script[type="application/json"][slot="data"]') as HTMLScriptElement;
  const buttonLabelled = (text: string) =>
    [...controls().shadowRoot.querySelectorAll("sl-button")].find((b: any) => b.textContent.trim() === text) as HTMLElement | undefined;
  const store = () => widget.simulationStore;

  beforeEach(async function () {
    document.body.insertAdjacentHTML(
      "beforeend",
      `<webwriter-evolution-sim id="sim">${dataBlockOf(snippet)}</webwriter-evolution-sim>`,
    );
    widget = document.getElementById("sim");
    await until("simulation ready", () => store()?.simulationStatus.get() === "ready");
  });

  afterEach(function () {
    document.designMode = "off";
    widget?.remove();
  });

  describe("modes", function () {
    it("a reader gets no configuration dialog", function () {
      assert.isNull(root().querySelector("#configuration"));
    });

    it("the configuration dialog appears in edit mode and goes away again", async function () {
      setEditMode(widget, true);
      await until("dialog in edit mode", () => root().querySelector("#configuration"));
      assert.isNotNull(root().querySelector("#configuration simulation-pre-configuration-aside"));
      setEditMode(widget, false);
      await until("dialog removed in read mode", () => !root().querySelector("#configuration"));
    });

    it("configureSimulation opens the dialog in edit mode", async function () {
      setEditMode(widget, true);
      await until("dialog", () => root().querySelector("#configuration"));
      widget.configureSimulation();
      const dialog = root().querySelector("#configuration") as any;
      assert.isTrue(dialog.open);
      dialog.close();
    });
  });

  describe("data block", function () {
    it("configures the run view", function () {
      assert.equal(runView().configuration.initOptions.seed.value, "island");
      assert.equal(store().currentActiveSimulationData.get().metadata.worldSize.x, 50);
    });

    it("an outside change updates the widget and starts a new simulation", async function () {
      const next = JSON.parse(dataBlock().textContent!);
      next.configuration.initOptions.worldSize.value = { x: 30, y: 20 };
      next.configuration.initOptions.seed.value = "other";
      dataBlock().textContent = JSON.stringify(next);
      await until("run view configuration", () => runView().configuration.initOptions.seed.value === "other");
      await until("new world", () => store().currentActiveSimulationData.get().metadata.worldSize.x === 30);
      assert.equal(store().currentActiveSimulationData.get().metadata.worldSize.y, 20);
    });

    it("a missing or incomplete configuration falls back to the defaults", async function () {
      const next = JSON.parse(dataBlock().textContent!);
      next.configuration.initOptions.seed.value = "other";
      dataBlock().textContent = JSON.stringify(next);
      await until("changed", () => runView().configuration.initOptions.seed.value === "other");
      dataBlock().textContent = "{}";
      await until("defaults", () => runView().configuration.initOptions.seed.value !== "other");
      dataBlock().textContent = JSON.stringify({ configuration: { initOptions: null } });
      await new Promise((resolve) => setTimeout(resolve, 100));
      assert.isNotNull(runView().configuration.initOptions, "configuration without initOptions was used");
    });

    it("a required initOptions entry that is missing takes its default", async function () {
      const next = JSON.parse(dataBlock().textContent!);
      next.configuration.initOptions.worldSize.value = { x: 30, y: 20 };
      dataBlock().textContent = JSON.stringify(next);
      await until("changed world", () => store().currentActiveSimulationData.get().metadata.worldSize.x === 30);
      delete next.configuration.initOptions.seed;
      delete next.configuration.initOptions.worldSize;
      dataBlock().textContent = JSON.stringify(next);
      await until("default world", () => store().currentActiveSimulationData.get().metadata.worldSize.x === 50);
      assert.equal(runView().configuration.initOptions.seed.value, "");
      assert.equal(runView().configuration.initOptions.initialFoodSourcesAmount.value, 25, "the other entries are kept");
    });

    it("the configuration dialog shows a missing chart key as off, like the run view", async function () {
      const next = JSON.parse(dataBlock().textContent!);
      delete next.configuration.graphs.showFoodAvailabilityGraph;
      dataBlock().textContent = JSON.stringify(next);
      setEditMode(widget, true);
      const aside = await until("aside", () => root().querySelector("simulation-pre-configuration-aside") as any);
      await until("configuration without the key", () => !Object.hasOwn(aside.configuration.graphs, "showFoodAvailabilityGraph"));
      await aside.updateComplete;
      const switches = [...aside.shadowRoot.querySelectorAll("sl-switch")].slice(-5) as any[];
      assert.deepEqual(switches.map((toggle) => toggle.checked), [true, true, false, true, true]);
      aside.toggleGraphOption("showPopulationGraph");
      await until("stored graphs", () => JSON.parse(dataBlock().textContent!).configuration.graphs.showPopulationGraph === false);
      assert.deepEqual(JSON.parse(dataBlock().textContent!).configuration.graphs, {
        enabled: true,
        showPopulationGraph: false,
        showFoodAvailabilityGraph: false,
        showAlleleShareGraph: true,
        showAlleleHistoricShareGraph: true,
      });
    });

    it("saving a configuration writes one data block in the old format", async function () {
      setEditMode(widget, true);
      const aside = await until("aside", () => root().querySelector("simulation-pre-configuration-aside"));
      const configuration = JSON.parse(JSON.stringify(runView().configuration));
      configuration.initOptions.seed.value = "a<b";
      configuration.initOptions.initialAgentsAmount.value = 7;
      aside.dispatchEvent(new CustomEvent("configuration-change", { detail: configuration, bubbles: true, composed: true }));
      await until("block text", () => dataBlock()?.textContent!.includes("initialAgentsAmount"));
      assert.equal(widget.querySelectorAll(":scope > script").length, 1, "number of data blocks");
      assert.equal(dataBlock().getAttribute("type"), "application/json");
      assert.equal(dataBlock().getAttribute("slot"), "data");
      assert.isFalse(dataBlock().textContent!.includes("<"), "unescaped <");
      const stored = JSON.parse(dataBlock().textContent!);
      assert.equal(Object.keys(stored).join(), "configuration");
      assert.equal(stored.configuration.initOptions.seed.value, "a<b");
      assert.equal(stored.configuration.initOptions.initialAgentsAmount.value, 7);
      assert.equal(runView().configuration.initOptions.initialAgentsAmount.value, 7);
    });
  });

  describe("run controls", function () {
    it("start, pause, step and reset work", async function () {
      await until("ready", () => ["ready", "paused"].includes(store().simulationStatus.get()));
      buttonLabelled("Start")!.click();
      await until("running", () => store().simulationStatus.get() === "running");
      const tick = store().currentActiveSimulationData.get().snapshot.tick;
      await until("ticks advance", () => store().currentActiveSimulationData.get().snapshot.tick > tick + 1);
      await until("pause label", () => buttonLabelled("Pause"));
      buttonLabelled("Pause")!.click();
      await until("paused", () => store().simulationStatus.get() === "paused");
      const paused = store().currentActiveSimulationData.get().snapshot.tick;
      buttonLabelled("Step")!.click();
      await until("one step", () => store().currentActiveSimulationData.get().snapshot.tick === paused + 1);
      buttonLabelled("Reset")!.click();
      await until("reset", () => store().simulationStatus.get() === "ready" && store().currentActiveSimulationData.get().snapshot.tick === 0);
    });

    it("the Simulation / Graphs switch marks the current view", async function () {
      const radios = () => [...controls().shadowRoot.querySelectorAll("sl-radio-button")] as any[];
      await until("checked simulation view", () => radios()[0]?.checked);
      assert.isFalse(radios()[1].checked);
      assert.deepEqual(radios().map((radio) => radio.size), ["small", "small"]);
      radios()[1].click();
      await until("graphs view", () => runView().mode === "graphs");
      await controls().updateComplete;
      assert.deepEqual(radios().map((radio) => radio.checked), [false, true]);
      runView().mode = "simulation";
      await until("checked simulation view again", () => radios()[0].checked && !radios()[1].checked);
    });

    it("Escape cancels the manual tool", function () {
      store().setActiveManualTool("remove-entity");
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
      assert.isNull(store().activeManualTool.get());
    });
  });

  describe("moving in the document", function () {
    it("the canvas is rebuilt once and the key listener is not doubled", async function () {
      const render = () => deepQuery(widget.shadowRoot, "simulation-state-render") as any;
      const first = await until("canvas app", () => render()?.app);
      document.body.append(widget);
      const second = await until("rebuilt app", () => render().app && render().app !== first && render().app);
      await until("simulation shown", () => render().currentWorldSize);
      assert.equal(render().shadowRoot.querySelectorAll("canvas").length, 1, "canvases after the move");
      assert.isNotNull(second.canvas.parentElement, "new canvas is attached");
      store().setActiveManualTool("remove-entity");
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
      assert.isNull(store().activeManualTool.get());
    });
  });

  describe("input, layout and theme", function () {
    const stateRender = () => runView().shadowRoot.querySelector("simulation-state-render") as any;
    const container = () => stateRender().shadowRoot.querySelector("#simulation-container") as HTMLElement;
    const toolButton = (text: string) =>
      [...runView().shadowRoot.querySelector("simulation-manual-tools").shadowRoot.querySelectorAll("sl-button")].find(
        (b: any) => b.textContent.trim() === text,
      ) as HTMLElement;
    const key = (k: string) => container().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
    const counts = () => {
      const snapshot = store().currentActiveSimulationData.get().snapshot;
      return { agents: snapshot.agents.length, food: snapshot.foodSources.length };
    };

    beforeEach(async function () {
      await until("canvas", () => stateRender().app && stateRender().currentWorldSize);
    });

    it("the world is a focusable group with a label", function () {
      assert.equal(container().tabIndex, 0);
      assert.equal(container().getAttribute("role"), "group");
      assert.isNotEmpty(container().getAttribute("aria-label"));
    });

    it("arrow keys move the cursor and Enter selects an entity", async function () {
      const target = store().currentActiveSimulationData.get().snapshot.foodSources[0].position;
      container().focus();
      await until("cursor", () => stateRender().cursorTile);
      stateRender().setCursorTile({ x: Math.max(0, target.x - 1), y: target.y });
      const before = stateRender().cursorTile;
      key("ArrowRight");
      const after = stateRender().cursorTile;
      assert.equal(after.x, Math.min(before.x + 1, stateRender().currentWorldSize.x - 1));
      key("Enter");
      await until("selection", () => store().currentSelection.get());
    });

    it("a tool button toggles an add tool and a tap on the world places the entity", async function () {
      toolButton("Food Source").click();
      assert.equal(store().activeManualTool.get(), "add-food-source");
      await until("pressed state", () => toolButton("Food Source").getAttribute("aria-pressed") === "true");
      const before = counts().food;
      const bounds = container().getBoundingClientRect();
      const init = { clientX: bounds.left + 3, clientY: bounds.top + 3, pointerType: "touch", bubbles: true };
      container().dispatchEvent(new PointerEvent("pointerdown", init));
      container().dispatchEvent(new PointerEvent("pointerup", init));
      container().dispatchEvent(new MouseEvent("click", init));
      await until("food source added", () => counts().food > before);
      toolButton("Food Source").click();
      assert.isNull(store().activeManualTool.get());
    });

    it("Enter places an agent with the agent tool", async function () {
      toolButton("Agent").click();
      container().focus();
      await until("cursor", () => stateRender().cursorTile);
      key("ArrowUp");
      key("ArrowUp");
      const before = counts().agents;
      key("Enter");
      await until("agent added", () => counts().agents > before);
    });

    it("beforeprint stores a still image of the world for the print view", async function () {
      const image = stateRender().shadowRoot.querySelector("#print-image") as HTMLImageElement;
      window.dispatchEvent(new Event("beforeprint"));
      assert.match(image.getAttribute("src") ?? "", /^data:image\/png;base64,/);
      assert.equal(getComputedStyle(image).display, "none");
    });

    it("the widget stays within 300 to 2100 pixels and follows the theme", async function () {
      const style = getComputedStyle(widget);
      assert.equal(style.maxWidth, "2100px");
      assert.match(style.minWidth, /300px/);
      const wrapper = document.createElement("div");
      wrapper.style.cssText = "--ww-text-color: rgb(1, 2, 3); --ww-font-family: monospace; --ww-theme-accent-1: rgb(9, 8, 7)";
      widget.replaceWith(wrapper);
      wrapper.append(widget);
      assert.equal(getComputedStyle(widget).color, "rgb(1, 2, 3)");
      assert.include(getComputedStyle(widget).fontFamily, "monospace");
      const { getAlleleColor } = await import("../src/components/simulation-analysis");
      assert.equal(getAlleleColor(0, widget), "rgb(9, 8, 7)");
      assert.equal(getAlleleColor(0), "#1f77b4");
      wrapper.replaceWith(widget);
    });
  });

  describe("data and integration", function () {
    const file = (text: string, name = "configuration.json") => new File([text], name, { type: "application/json" });
    const dataText = () => dataBlock().textContent;

    it("signals publish the population and the history table", async function () {
      const population = widget.signals.population.signal;
      const history = widget.signals.history.signal;
      assert.strictEqual(widget.signals.population.signal, population, "signal instances are stable");
      assert.equal(population.get(), store().currentActiveSimulationData.get().snapshot.agents.length);
      const table = history.get();
      assert.deepEqual(table.columns.slice(0, 4), ["tick", "population", "food_sources", "available_food_sources"]);
      assert.include(table.columns, "mean_vision_range");
      assert.equal(table.rows.length, store().simulationHistory.length);
      assert.isTrue(table.rows.every((row: unknown[]) => row.length === table.columns.length));
      const rows = table.rows.length;
      await store().runNextTick();
      assert.equal(history.get().rows.length, rows + 1);
      assert.equal(history.get().rows.at(-1)[0], store().currentActiveSimulationData.get().snapshot.tick);
    });

    it("publishes values matching their declared shapes", function () {
      const signals: Record<string, { shape: string; signal: { get(): unknown } }> = widget.signals;
      assert.hasAllKeys(signals, ["population", "history"]);
      for (const [name, { shape, signal }] of Object.entries(signals)) {
        assert.isTrue(hasShape(shape, signal.get()), `${name} is a ${shape}`);
      }
    });

    it("exports the history as CSV", async function () {
      await store().runNextTick();
      const exported: File = widget.exportHistoryCsv();
      assert.equal(exported.type, "text/csv");
      assert.match(exported.name, /\.csv$/);
      const lines = (await exported.text()).trimEnd().split("\r\n");
      assert.equal(lines[0], widget.signals.history.signal.get().columns.join(","));
      assert.equal(lines.length, store().simulationHistory.length + 1);
    });

    it("imports a configuration file only when the apply function runs", async function () {
      const before = dataText();
      const apply = await widget.importConfiguration([file(JSON.stringify(configurationFixture))]);
      assert.equal(dataText(), before, "nothing changed before apply");
      apply();
      await until("new world", () => store().currentActiveSimulationData.get().metadata.worldSize.x === 20);
      assert.equal(runView().configuration.initOptions.seed.value, "imported");
      assert.isFalse(runView().configuration.graphs.showFoodAvailabilityGraph);
    });

    it("rejects invalid configuration files and leaves the widget alone", async function () {
      const before = dataText();
      const broken = JSON.parse(JSON.stringify(configurationFixture));
      broken.configuration.initOptions.mutationRate.value = 7;
      for (const text of ["not json", "[]", "{}", JSON.stringify(broken)]) {
        let message = "";
        try {
          await widget.importConfiguration([file(text)]);
        } catch (error: any) {
          message = error.message;
        }
        assert.isNotEmpty(message, `rejected: ${text.slice(0, 20)}`);
      }
      assert.equal(dataText(), before);
    });

    it("a configuration export imports back unchanged", async function () {
      const exported: File = widget.exportConfiguration();
      assert.equal(exported.type, "application/json");
      const original = JSON.parse(await exported.text());
      const next = JSON.parse(JSON.stringify(configurationFixture));
      (await widget.importConfiguration([file(JSON.stringify(next))]))();
      await until("imported", () => runView().configuration.initOptions.seed.value === "imported");
      (await widget.importConfiguration([exported]))();
      await until("restored", () => runView().configuration.initOptions.seed.value === original.configuration.initOptions.seed.value);
      assert.deepEqual(JSON.parse(await widget.exportConfiguration().text()), original);
    });
  });

  describe("language", function () {
    it("the widget's language switches the texts of nested components", async function () {
      assert.isFalse(widget.hasAttribute("lang"), "no lang yet");
      widget.setAttribute("lang", "de");
      await until("German reset button", () => buttonLabelled("Zurücksetzen"));
      assert.equal(widget.getAttribute("lang"), "de", "lang attribute stays as authored");
      assert.notEqual(widget.options.configureSimulation.label._, "Configure simulation", "action label translated");
      widget.setAttribute("lang", "fr");
      await until("French reset button", () => buttonLabelled("Réinitialiser") || buttonLabelled("Réinitialisation") || buttonLabelled("Reset") === undefined);
      widget.setAttribute("lang", "xx-unknown");
      await until("source language fallback", () => buttonLabelled("Reset"));
    });

    it("the charts follow the language", async function () {
      widget.setAttribute("lang", "en");
      await until("English", () => buttonLabelled("Reset"));
      const view = runView();
      view.mode = "graphs";
      await view.updateComplete;
      const analysis = () => view.shadowRoot.querySelector("simulation-analysis-view");
      const wrappers = () => [...analysis().shadowRoot.querySelectorAll("chart-wrapper")] as any[];
      const byLabel = (label: string) => wrappers().find((w) => w.label === label);
      await until("charts", () => wrappers().length >= 2);
      const population = byLabel("Population development"), food = byLabel("Food availability");
      assert.equal(population.chartOptions.scales.y.title.text, "Agents");
      population.chartData = {datasets: [{label: "Population", data: [{x: 4, y: 21}, {x: 5, y: 24}]}]};
      await population.updateComplete;
      const table = () => population.shadowRoot.querySelector(".chart-values table");
      assert.equal(table().caption.textContent, "Population development");
      assert.equal(table().tHead.rows[0].cells[0].textContent, "Tick");
      assert.equal(table().tBodies[0].rows[1].cells[1].textContent, "24");
      population.chart.setDatasetVisibility(0, false);
      population.chart.update("none");
      assert.isNull(table());
      population.chart.setDatasetVisibility(0, true);
      population.chart.update("none");
      assert.isNotNull(table());
      const firstOptions = population.chartOptions;
      population.style.color = "rgb(170, 190, 210)";
      widget.ownerDocument.dispatchEvent(new Event("ww-themechange"));
      await until("theme refresh", () => population.chartOptions !== firstOptions && population.chart?.options.color === "rgb(170, 190, 210)");
      widget.setAttribute("lang", "de");
      await until("German axis", () => population.chartOptions.scales.y.title.text === "Agenten");
      assert.equal(food.chartData.datasets[0].label, "Verfügbare Nahrung");
      widget.removeAttribute("lang");
      await until("source again", () => population.chartOptions.scales.y.title.text === "Agents");
    });
  });
});

describe("island-evolution snippet", function () {
  const content = () => {
    const template = document.createElement("template");
    template.innerHTML = snippet;
    return template.content;
  };

  it("holds no editor artifacts", function () {
    const elements = [...content().querySelectorAll("*")];
    const marked = elements.filter((element) =>
      [...element.classList].some((name) => /^ww-(widget$|v\d|pkg-)/.test(name))
      || element.getAttribute("contenteditable") === ""
      || element.getAttribute("tabindex") === "-1");
    assert.isEmpty(marked.map((element) => element.outerHTML.slice(0, 80)));
  });

  it("uses the current task elements, not the wrappers of the deprecated quiz package", function () {
    assert.isNull(content().querySelector("webwriter-quiz, webwriter-task, webwriter-task-prompt"));
    assert.isNotNull(content().querySelector('webwriter-text > p[slot="prompt"]'));
  });

  it("its data block is a configuration the widget accepts", function () {
    const text = dataBlockOf(snippet).replace(/^<script[^>]*>/, "").replace(/<\/script>$/, "");
    assert.doesNotThrow(() => parseConfigurationFile(text));
  });

  it("has one translation entry for each of its texts", function () {
    const fragment = content();
    const localization = fragment.querySelector("script.snippet-localization")!;
    const translations = JSON.parse(localization.textContent!);
    localization.remove();
    // Keys are `<trimmed text>#<occurrence>`, as the editor applies them.
    const walker = document.createTreeWalker(fragment, NodeFilter.SHOW_TEXT);
    const counts = new Map<string, number>();
    const keys: string[] = [];
    while (walker.nextNode()) {
      const node = walker.currentNode as Text;
      const text = node.data.trim();
      if (!text || node.parentElement?.closest("math, script")) continue;
      const count = (counts.get(text) ?? 0) + 1;
      counts.set(text, count);
      keys.push(`${text}#${count}`);
    }
    assert.sameMembers(Object.keys(translations), keys);
  });
});

mocha.run();
