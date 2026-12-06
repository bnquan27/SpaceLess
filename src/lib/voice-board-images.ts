export interface VoiceBoardImage {
  id: string;
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  dataURL: string;
  created: number;
}

export const voiceBoardImageMaxBytes = 1024 * 1024;
const roomImageMaxBytes = 8 * voiceBoardImageMaxBytes;
const roomImageMaxCount = 32;
const maxEncodedBytes = Math.ceil(voiceBoardImageMaxBytes / 3) * 4;
const imageSignatures = {
  'image/png': 'iVBORw0KGgo',
  'image/jpeg': '/9j/',
  'image/webp': 'UklGR',
};

export function isVoiceBoardImageId(id: unknown): id is string {
  return typeof id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id);
}

function imageBytes(dataURL: string) {
  const base64Length = dataURL.length - dataURL.indexOf(',') - 1;
  const padding = dataURL.endsWith('==') ? 2 : dataURL.endsWith('=') ? 1 : 0;
  return base64Length / 4 * 3 - padding;
}

function readImage(value: unknown): VoiceBoardImage | undefined {
  if (!value || typeof value !== 'object' || !('id' in value) || !isVoiceBoardImageId(value.id) ||
      !('mimeType' in value) || !('dataURL' in value) || typeof value.dataURL !== 'string' ||
      !('created' in value) || typeof value.created !== 'number' || !Number.isFinite(value.created)) return;
  const { id, mimeType, dataURL, created } = value;
  if (mimeType !== 'image/png' && mimeType !== 'image/jpeg' && mimeType !== 'image/webp') return;
  const prefix = 'data:' + mimeType + ';base64,';
  if (dataURL.length > prefix.length + maxEncodedBytes || !dataURL.startsWith(prefix + imageSignatures[mimeType])) return;
  const payload = dataURL.slice(prefix.length);
  if (payload.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(payload) || imageBytes(dataURL) > voiceBoardImageMaxBytes) return;
  if (mimeType === 'image/webp' && atob(payload.slice(0, 16)).slice(8) !== 'WEBP') return;
  return { id, mimeType, dataURL, created };
}

export function addVoiceBoardImage(files: ReadonlyMap<string, VoiceBoardImage>, value: unknown) {
  if (value && typeof value === 'object' && 'id' in value && typeof value.id === 'string' && files.has(value.id)) return;
  const image = readImage(value);
  if (!image) return;
  const bytes = [...files.values()].reduce((total, file) => total + imageBytes(file.dataURL), imageBytes(image.dataURL));
  if (files.size >= roomImageMaxCount || bytes > roomImageMaxBytes) return;
  return image;
}
