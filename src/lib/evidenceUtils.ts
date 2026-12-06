import type { EvidenceMimeType, TransactionEvidenceInput } from './ispTypes';

const MAX_IMAGE_DIM = 1280;
const MAX_PDF_BYTES = 550 * 1024;
const MAX_DATAURL_CHARS = 850000;

export function formatFileSize(bytes: number): string {
  if (!bytes || bytes < 1024) return `${Math.max(1, bytes || 0)} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Gagal membaca file bukti.'));
    };
    reader.onerror = () => reject(new Error('Gagal membaca file bukti.'));
    reader.readAsDataURL(file);
  });
}

function estimateBytesFromDataUrl(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return dataUrl.length;
  const base64 = dataUrl.slice(commaIdx + 1);
  return Math.round((base64.length * 3) / 4);
}

function compressImageToJpeg(file: File): Promise<TransactionEvidenceInput> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        let { width, height } = img;
        if (width > MAX_IMAGE_DIM || height > MAX_IMAGE_DIM) {
          if (width >= height) {
            height = Math.round((height * MAX_IMAGE_DIM) / width);
            width = MAX_IMAGE_DIM;
          } else {
            width = Math.round((width * MAX_IMAGE_DIM) / height);
            height = MAX_IMAGE_DIM;
          }
        }

        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, width);
        canvas.height = Math.max(1, height);
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(objectUrl);
          reject(new Error('Browser tidak mendukung pemrosesan gambar.'));
          return;
        }

        // Fill white background in case PNG has transparency
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

        let quality = 0.82;
        let dataUrl = canvas.toDataURL('image/jpeg', quality);
        while (dataUrl.length > MAX_DATAURL_CHARS && quality > 0.4) {
          quality -= 0.12;
          dataUrl = canvas.toDataURL('image/jpeg', quality);
        }

        URL.revokeObjectURL(objectUrl);
        if (dataUrl.length > MAX_DATAURL_CHARS) {
          reject(new Error('Ukuran gambar masih terlalu besar setelah kompresi.'));
          return;
        }

        const baseName = file.name.replace(/\.[^/.]+$/, '').slice(0, 120) || 'struk';
        resolve({
          fileName: `${baseName}.jpg`,
          mimeType: 'image/jpeg',
          sizeBytes: estimateBytesFromDataUrl(dataUrl),
          dataUrl,
        });
      } catch (err) {
        URL.revokeObjectURL(objectUrl);
        reject(err instanceof Error ? err : new Error('Gagal mengompresi gambar struk.'));
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Format gambar tidak didukung oleh browser. Gunakan JPG, PNG, atau WebP.'));
    };
    img.src = objectUrl;
  });
}

export async function processEvidenceFile(file: File): Promise<TransactionEvidenceInput> {
  if (file.type === 'application/pdf') {
    if (file.size > MAX_PDF_BYTES) {
      throw new Error('Ukuran PDF nota maksimal 550 KB. Gunakan file yang lebih kecil atau foto/screenshot struk.');
    }
    const dataUrl = await readAsDataUrl(file);
    if (dataUrl.length > MAX_DATAURL_CHARS) {
      throw new Error('Ukuran PDF melebihi batas penyimpanan. Kompres PDF atau unggah sebagai gambar.');
    }
    return {
      fileName: file.name.slice(0, 160),
      mimeType: 'application/pdf',
      sizeBytes: file.size || estimateBytesFromDataUrl(dataUrl),
      dataUrl,
    };
  }

  if (file.type.startsWith('image/')) {
    const allowedDirect: EvidenceMimeType[] = ['image/jpeg', 'image/png', 'image/webp'];
    // Small direct JPEG/PNG/WebP under 180 KB can also be compressed cleanly via canvas for uniform size
    if (allowedDirect.includes(file.type as EvidenceMimeType) && file.size <= 160 * 1024) {
      const dataUrl = await readAsDataUrl(file);
      if (dataUrl.length <= 240000) {
        return {
          fileName: file.name.slice(0, 160),
          mimeType: file.type as EvidenceMimeType,
          sizeBytes: file.size || estimateBytesFromDataUrl(dataUrl),
          dataUrl,
        };
      }
    }
    return compressImageToJpeg(file);
  }

  throw new Error('Format file harus berupa gambar (JPG/PNG/WebP) atau dokumen PDF.');
}
