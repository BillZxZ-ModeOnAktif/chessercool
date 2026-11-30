/** Hand-off of an image from live capture to the screenshot review dialog. */
let pending: Uint8Array | null = null;
export function setPendingImage(bytes: Uint8Array): void { pending = bytes; }
export function takePendingImage(): Uint8Array | null { const p = pending; pending = null; return p; }
