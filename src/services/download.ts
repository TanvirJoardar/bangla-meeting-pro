export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
export const safeName = (s: string) => s.replace(/[\\/:*?"<>|]+/g, '_').trim().slice(0, 80) || 'meeting';
export const extFor = (type: string) => (type.includes('mp4') ? 'mp4' : type.includes('ogg') ? 'ogg' : type.startsWith('audio') ? 'webm' : 'webm');
