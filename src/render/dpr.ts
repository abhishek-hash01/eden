/** Canvas pixels per CSS pixel. Capped: a phone at 3x would draw more than twice the pixels for no visible gain. */
export const pixelRatio = () => Math.min(2, window.devicePixelRatio || 1);
