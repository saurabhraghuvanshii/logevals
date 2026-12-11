/** Float32 vectors are stored in SQLite as raw little-endian BLOBs. */
export function vectorToBlob(vector: Float32Array): Buffer {
  return Buffer.from(vector.buffer, vector.byteOffset, vector.byteLength);
}

export function blobToVector(blob: Uint8Array): Float32Array {
  if (blob.byteLength % 4 !== 0) throw new Error("Vector blob length is not a multiple of 4");
  // Copy so the vector is aligned and does not alias SQLite's buffer.
  const copy = new Uint8Array(blob);
  return new Float32Array(copy.buffer, 0, copy.byteLength / 4);
}
