export interface Peaks {
  values: Uint8Array;
  loudest: number;
}

// How much taller the bars get at the spot that is playing, and how far around it, in pixels.
const SWELL = 0.35;
const SWELL_WIDTH = 16;
const NOT_PLAYED = 0.35;

/** The position goes from 0 to 1, or is null while the sound does not play. */
export function drawWaveform(
  canvas: HTMLCanvasElement,
  { values, loudest }: Peaks,
  color: string,
  position: number | null,
  swells: boolean,
) {
  const context = canvas.getContext("2d");
  if (!context) return;
  const scale = window.devicePixelRatio;
  const { clientWidth, clientHeight } = canvas;
  const width = Math.round(clientWidth * scale);
  const height = Math.round(clientHeight * scale);
  // Setting the size takes new memory, also when it stays the same.
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  context.clearRect(0, 0, width, height);
  context.fillStyle = color;
  const barWidth = width / values.length;
  values.forEach((value, index) => {
    const place = index / values.length;
    context.globalAlpha = position !== null && place > position ? NOT_PLAYED : 1;
    const distance = position === null ? Infinity : (place - position) * clientWidth;
    const swell = swells ? SWELL * Math.exp(-((distance / SWELL_WIDTH) ** 2)) : 0;
    // Quiet sounds are drawn as tall as loud ones, so their shape is still visible.
    const barHeight = Math.max(scale, ((value / loudest) * height * (1 + swell)) / (1 + SWELL));
    // Whole pixels, so that no gaps show between the bars.
    const left = Math.floor(index * barWidth);
    const right = Math.ceil((index + 1) * barWidth);
    context.fillRect(left, (height - barHeight) / 2, right - left, barHeight);
  });
  if (position === null) return;
  context.globalAlpha = 1;
  context.fillStyle = "white";
  context.fillRect(Math.min(position * width, width - scale), 0, scale, height);
}
