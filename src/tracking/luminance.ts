/** Measures picture brightness on a tiny 32×18 copy of the frame (≈0.3 ms, run every ~0.5 s). */
export class LuminanceSampler {
  private readonly canvas: HTMLCanvasElement;
  private readonly context: CanvasRenderingContext2D | null;

  constructor(private readonly width = 32, private readonly height = 18) {
    this.canvas = document.createElement("canvas");
    this.canvas.width = width;
    this.canvas.height = height;
    this.context = this.canvas.getContext("2d", { willReadFrequently: true });
  }

  /** Mean luminance 0..255, or null when the frame cannot be read. */
  sample(video: HTMLVideoElement): number | null {
    if (!this.context || video.readyState < 2) return null;
    this.context.drawImage(video, 0, 0, this.width, this.height);
    const data = this.context.getImageData(0, 0, this.width, this.height).data;
    let sum = 0;
    for (let i = 0; i < data.length; i += 4) {
      sum += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
    }
    return sum / (data.length / 4);
  }
}
