// Gives a file made on the device to the person.

/** On a phone the share sheet (print, save, send), elsewhere a download. */
export async function handOver(bytes: Uint8Array, filename: string, type = "application/pdf"): Promise<void> {
  const file = new File([bytes as BlobPart], filename, { type });
  if (window.matchMedia("(pointer: coarse)").matches && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return;
    } catch (err) {
      // Closed without choosing; anything else (e.g. the tap is too long ago): download
      if (err instanceof DOMException && err.name === "AbortError") return;
    }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
