type Rgb = [number, number, number];

export function normalizeAccent(value: string): string | undefined {
  const digits = value.trim().toLowerCase().replace(/^#/, "");
  if (/^[0-9a-f]{6}$/.test(digits)) return "#" + digits;
  if (/^[0-9a-f]{3}$/.test(digits)) return "#" + [...digits].map(digit => digit.repeat(2)).join("");
}

function rgb(hex: string): Rgb {
  return [1, 3, 5].map(start => Number.parseInt(hex.slice(start, start + 2), 16)) as Rgb;
}

function hex(color: Rgb): string {
  return "#" + color.map(channel => channel.toString(16).padStart(2, "0")).join("");
}

function mix(from: Rgb, to: Rgb, amount: number): Rgb {
  return from.map((channel, index) => Math.round(channel + amount * (to[index] - channel))) as Rgb;
}

function luminance(color: Rgb): number {
  const [r, g, b] = color.map(byte => {
    const channel = byte / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: Rgb, b: Rgb): number {
  const [lower, higher] = [luminance(a), luminance(b)].sort((left, right) => left - right);
  return (higher + 0.05) / (lower + 0.05);
}

export function accentPalette(value: string, dark = false, secondary?: string) {
  const normalized = normalizeAccent(value);
  if (!normalized) return undefined;
  const chosen = rgb(normalized);
  const surface = rgb(normalizeAccent(secondary ?? "") ?? normalized);
  const paper = rgb(dark ? "#1e1d1a" : "#f4f4ee");
  const field = rgb(dark ? "#282722" : "#fdfdf8");
  const ink = rgb(dark ? "#f4f0e8" : "#222724");
  const panel = mix(paper, surface, dark ? 0.15 : 0.09);
  // Adjust towards ink until controls are readable on both paper and the tinted surface.
  let shade = chosen;
  for (let weight = 1; Math.min(contrast(shade, panel), contrast(shade, paper), contrast(shade, field)) < 5 && weight <= 20; weight += 1) {
    shade = mix(chosen, ink, weight / 20);
  }
  return { "--accent": hex(shade), "--strong": hex(mix(shade, ink, 0.22)), "--panel": hex(panel) };
}
