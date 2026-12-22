// Phone photos are 3 to 12 MB. A page of text reads just as well at 2,200 pixels, and it also turns
// iPhone HEIC pictures into JPEG, which every reader understands.
const MAX = 2200;

/** A smaller JPEG of a photo, or the file as it is when it is not a photo or can't be opened here. */
export async function shrinkPhoto(file) {
  if (!/^image\//.test(file.type) && !/\.hei[cf]$/i.test(file.name)) return file;
  if (/jpe?g|png|webp/.test(file.type) && file.size < 1024 * 1024) return file;
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, MAX / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close?.();
    const blob = await new Promise((done) => canvas.toBlob(done, 'image/jpeg', 0.86));
    return blob ? new File([blob], `${file.name.replace(/\.[^.]+$/, '') || 'photo'}.jpg`, { type: 'image/jpeg' }) : file;
  } catch {
    return file;
  }
}
