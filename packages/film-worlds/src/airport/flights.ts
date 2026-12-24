import { type Draw, text } from "./signs";

/** The invented network of Averly International. No real airline, airport or city code. */
export const AIRPORT = "Averly International";
export const AIRLINE = { name: "NORTHWAY", code: "NW", navy: "#16304f", gold: "#e8a81c" } as const;

export interface Flight {
  time: string;
  flight: string;
  to: string;
  gate: string;
  desk: string;
  status: string;
  colour: string;
}

const row = (time: string, flight: string, to: string, gate: string, desk: string, status = "On time", colour = "#d5dee6"): Flight => ({ time, flight, to, gate, desk, status, colour });

export const DEPARTURES: readonly Flight[] = [
  row("14:05", "HV 0087", "Tessin Vale", "9", "01-04", "Departed", "#8d9aa6"),
  row("14:20", "SA 2199", "Port Selwyn", "14", "17-20", "Closed", "#e07b6a"),
  row("14:35", "NW 0412", "Kestrel Bay", "12", "09-14", "Boarding", "#7fd08a"),
  row("14:50", "NW 0418", "Larmont", "11", "09-14", "Boarding", "#7fd08a"),
  row("15:05", "SA 2207", "Orbrook", "16", "17-20"),
  row("15:20", "HV 0091", "Tessin Vale", "8", "01-04"),
  row("15:35", "NW 0430", "Halden Ridge", "12", "09-14", "Delayed 16:10", "#f0b43c"),
  row("15:40", "KE 0552", "Marrow Point", "21", "05-08"),
  row("16:00", "NW 1207", "Selwick Sound", "10", "09-14"),
  row("16:15", "SA 2215", "Dunmere", "15", "17-20"),
  row("16:30", "KE 0558", "New Carrow", "22", "05-08"),
  row("16:45", "NW 0442", "Vantry", "12", "09-14"),
  row("17:05", "HV 0099", "Ashcombe", "7", "01-04"),
  row("17:20", "NW 1215", "Coral Heath", "11", "09-14"),
];

/** Flight table for boards and hung screens. */
export const flightTable =
  (rows: readonly Flight[], title: string, opts: { arrivals?: boolean; clock?: string } = {}): Draw =>
  (c, w, h) => {
    c.fillStyle = "#0b1420";
    c.fillRect(0, 0, w, h);
    const line = h / (rows.length + 2.1);
    c.fillStyle = AIRLINE.gold;
    c.fillRect(0, 0, w, line * 1.2);
    text(c, title, w * 0.02, line * 0.63, line * 0.78, { colour: "#10151b", weight: 700 });
    text(c, opts.clock ?? "14:27", w * 0.98, line * 0.63, line * 0.78, { colour: "#10151b", weight: 700, align: "right" });
    const at = opts.arrivals ? [0.02, 0.13, 0.31, 0.62, 0.74] : [0.02, 0.13, 0.31, 0.58, 0.66, 0.79];
    const heads = opts.arrivals ? ["Time", "Flight", "From", "Belt", "Status"] : ["Time", "Flight", "To", "Gate", "Check-in", "Status"];
    for (const [i, words] of heads.entries()) text(c, words, w * at[i]!, line * 1.68, line * 0.42, { colour: "#8ea2b5", weight: 500 });
    for (const [i, r] of rows.entries()) {
      const y = line * (2.1 + i);
      c.fillStyle = i % 2 ? "#0f1b2a" : "#142436";
      c.fillRect(0, y, w, line);
      const cells = opts.arrivals ? [r.time, r.flight, r.to, r.gate, r.status] : [r.time, r.flight, r.to, r.gate, r.desk, r.status];
      for (const [j, cell] of cells.entries())
        text(c, cell, w * at[j]!, y + line * 0.53, line * 0.6, { weight: j === 2 ? 600 : 500, colour: j === cells.length - 1 ? r.colour : j === 0 ? "#ffd777" : "#eef3f7", max: w * ((at[j + 1] ?? 1) - at[j]! - 0.01) });
    }
  };

/** The airline's name with its mark: two rising bars. */
export const airlineMark =
  (sub = "", background = "#16304f", colour = "#ffffff"): Draw =>
  (c, w, h) => {
    c.fillStyle = background;
    c.fillRect(0, 0, w, h);
    const s = Math.min(h * (sub ? 0.36 : 0.5), w * 0.11);
    const y = h * (sub ? 0.4 : 0.52);
    const x = w / 2 - s * 4.2;
    c.fillStyle = AIRLINE.gold;
    for (const k of [0, 1]) {
      c.beginPath();
      c.moveTo(x + k * s * 0.5, y + s * 0.5);
      c.lineTo(x + k * s * 0.5 + s * 0.34, y + s * 0.5);
      c.lineTo(x + k * s * 0.5 + s * 0.84, y - s * 0.5);
      c.lineTo(x + k * s * 0.5 + s * 0.5, y - s * 0.5);
      c.fill();
    }
    text(c, AIRLINE.name, x + s * 1.7, y + s * 0.03, s * 1.2, { colour, weight: 700, max: s * 7 });
    if (sub) text(c, sub, w / 2, h * 0.76, h * 0.17, { colour, weight: 400, align: "center", max: w * 0.9 });
  };
