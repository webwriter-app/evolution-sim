import { css, nothing, PropertyValues, render } from "lit";
import { LitElementWw } from "@webwriter/lit";
import { property, query } from "lit/decorators.js";
import { html } from "@lit-labs/signals";
import {
  BarController,
  BarElement,
  CategoryScale,
  Chart,
  ChartConfiguration,
  ChartData,
  ChartOptions,
  ChartType,
  Filler,
  Legend,
  LinearScale,
  LineController,
  LineElement,
  PointElement,
  Tooltip,
} from "chart.js";
import { hasNoValue } from "../model/type-guards";

Chart.register(
  BarController,
  BarElement,
  CategoryScale,
  Filler,
  Legend,
  LinearScale,
  LineController,
  LineElement,
  PointElement,
  Tooltip,
);

export class ChartWrapper extends LitElementWw {
  @property({ attribute: true })
  accessor type: ChartType = "line";

  @property({ attribute: false })
  accessor chartData: ChartData = { datasets: [] };

  @property({ attribute: false })
  accessor chartOptions: ChartOptions = {};

  @property({ attribute: true })
  accessor label = "Chart";

  @query("canvas")
  accessor canvas!: HTMLCanvasElement;

  private chart: Chart | null = null;

  static readonly styles = css`
    :host {
      display: block;
      min-height: var(--chart-height, 15rem);
    }

    .canvas-frame {
      height: var(--chart-height, 15rem);
      position: relative;
      width: 100%;
    }

    .chart-values {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }

    canvas {
      height: 100% !important;
      width: 100%;
    }
  `;

  private createChart() {
    const context = this.canvas.getContext("2d");

    if (hasNoValue(context)) {
      throw new Error("Could not create chart without a 2D canvas context");
    }

    this.chart = new Chart(context, {
      type: this.type,
      plugins: [{id: "evolution-values", afterUpdate: (chart: Chart) => this.renderValues(chart)}],
      data: this.chartData,
      options: { color: getComputedStyle(this).color, ...this.chartOptions },
    } as ChartConfiguration);
  }

  /** Keep a labeled table of the same visible series for readers who cannot see the canvas. */
  private renderValues(chart: Chart) {
    const target = this.shadowRoot!.querySelector<HTMLElement>(".chart-values")!;
    const series = chart.data.datasets.filter((_, i) => chart.isDatasetVisible(i));
    const axis = chart.scales.x?.options;
    const title = axis && "title" in axis ? axis.title : null;
    const column = title && typeof title === "object" && "text" in title ? title.text : "";
    const rows = new Map<string, Map<number, number>>();
    series.forEach((dataset, columnIndex) => {
      dataset.data.forEach((point, index) => {
        if (point == null) return;
        const [x, y] = typeof point === "number"
          ? [chart.data.labels?.[index] ?? index, point]
          : Array.isArray(point) ? point : [point.x, point.y];
        if (x == null || y == null) return;
        const key = String(x);
        const row = rows.get(key) ?? new Map<number, number>();
        row.set(columnIndex, y);
        rows.set(key, row);
      });
    });
    render(!rows.size ? nothing : html`
      <table>
        <caption>${this.label}</caption>
        <thead><tr><th scope="col">${column}</th>${series.map(line => html`<th scope="col">${line.label}</th>`)}</tr></thead>
        <tbody>${Array.from(rows, ([label, row]) => html`<tr>
          <th scope="row">${label}</th>
          ${series.map((_, i) => html`<td>${row.get(i) ?? ""}</td>`)}
        </tr>`)}</tbody>
      </table>`, target);
  }

  private updateChart() {
    if (hasNoValue(this.chart)) {
      return;
    }

    this.chart.data = this.chartData;
    this.chart.options = { color: getComputedStyle(this).color, ...this.chartOptions };
    this.chart.update("none");
  }

  connectedCallback() {
    super.connectedCallback();
    if (this.hasUpdated) this.requestUpdate();
  }

  protected updated(changedProperties: PropertyValues<this>) {
    if (!this.isConnected) return;
    if (hasNoValue(this.chart)) {
      this.createChart();
      return;
    }

    if (changedProperties.has("type")) {
      this.chart.destroy();
      this.createChart();
      return;
    }

    this.updateChart();
  }

  disconnectedCallback() {
    super.disconnectedCallback();

    this.chart?.destroy();
    this.chart = null;
  }

  render() {
    return html`
      <div class="canvas-frame">
        <canvas aria-label=${this.label} role="img"></canvas>
        <div class="chart-values"></div>
      </div>
    `;
  }
}
