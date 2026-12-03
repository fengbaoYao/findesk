"use client";

import { useEffect, useRef } from "react";
import { createChart, CandlestickSeries, LineSeries, HistogramSeries } from "lightweight-charts";
import type { ChartPoint } from "@/lib/v2/api";

function toTime(d: string) {
  return d.slice(0, 10);
}

function sma(data: ChartPoint[], n: number) {
  const out: { time: string; value: number }[] = [];
  for (let i = 0; i < data.length; i++) {
    if (i < n - 1) continue;
    let s = 0;
    let ok = true;
    for (let j = i - n + 1; j <= i; j++) {
      const c = data[j].close;
      if (c == null) {
        ok = false;
        break;
      }
      s += c;
    }
    if (ok) out.push({ time: toTime(data[i].date), value: +(s / n).toFixed(3) });
  }
  return out;
}

export function KChart({
  data,
  height = 360,
  showMA = true,
  showVolume = true,
}: {
  data: ChartPoint[];
  height?: number;
  showMA?: boolean;
  showVolume?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!ref.current || !data.length) return;
    const el = ref.current;

    const chart = createChart(el, {
      width: el.clientWidth,
      height,
      layout: {
        background: { color: "transparent" },
        textColor: "#64748b",
        fontSize: 10.5,
        fontFamily: "'SF Mono', ui-monospace, Menlo, monospace",
      },
      grid: {
        vertLines: { color: "rgba(17,24,39,0.05)" },
        horzLines: { color: "rgba(17,24,39,0.05)" },
      },
      timeScale: {
        borderColor: "rgba(17,24,39,0.12)",
        timeVisible: false,
        secondsVisible: false,
        rightOffset: 2,
        barSpacing: 7,
        minBarSpacing: 2,
      },
      rightPriceScale: { borderColor: "rgba(17,24,39,0.12)" },
      crosshair: {
        vertLine: { color: "rgba(12,102,85,.4)", labelBackgroundColor: "#0c6655" },
        horzLine: { color: "rgba(12,102,85,.4)", labelBackgroundColor: "#0c6655" },
      },
      handleScroll: { mouseWheel: false, pressedMouseMove: true },
      handleScale: { axisPressedMouseMove: { time: true, price: true }, mouseWheel: false, pinch: true },
    });

    const up = "#cf3b2b";
    const down = "#0e7c58";
    const valid = data.filter((p) => p.open != null && p.high != null && p.low != null && p.close != null);

    if (showVolume) {
      const vol = chart.addSeries(HistogramSeries, {
        priceFormat: { type: "volume" },
        priceScaleId: "vol",
      });
      chart.priceScale("vol").applyOptions({ scaleMargins: { top: 0.8, bottom: 0 } });
      vol.setData(
        valid.map((p) => ({
          time: toTime(p.date),
          value: p.volume ?? 0,
          color: (p.close! >= p.open! ? up : down) + "55",
        })),
      );
    }

    const candles = chart.addSeries(CandlestickSeries, {
      upColor: up,
      downColor: down,
      borderVisible: false,
      wickUpColor: up,
      wickDownColor: down,
    });
    candles.setData(valid.map((p) => ({ time: toTime(p.date), open: p.open!, high: p.high!, low: p.low!, close: p.close! })));

    if (showMA) {
      const specs: [number, string][] = [[5, "#d97706"], [20, "#0c6655"], [60, "#1d5bbf"]];
      for (const [n, color] of specs) {
        const line = chart.addSeries(LineSeries, {
          color,
          lineWidth: 1,
          priceLineVisible: false,
          lastValueVisible: false,
          crosshairMarkerVisible: false,
        });
        line.setData(sma(valid, n));
      }
    }

    chart.timeScale().fitContent();

    const ro = new ResizeObserver(() => {
      if (ref.current) chart.applyOptions({ width: ref.current.clientWidth });
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      chart.remove();
    };
  }, [data, height, showMA, showVolume]);

  return <div ref={ref} style={{ width: "100%" }} />;
}
