import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";

const extensions = ["KHR_meshopt_compression", "EXT_meshopt_compression"];

// Only the thumbnail copy is expanded; uploaded assets stay compressed.
export async function decodeMeshoptGlb(input) {
  if (input.length < 20 || input.readUInt32LE(0) !== 0x46546c67 || input.readUInt32LE(4) !== 2) {
    throw new Error("Ongeldig GLB-bestand.");
  }
  let json;
  let binary;
  for (let offset = 12; offset < input.length;) {
    const length = input.readUInt32LE(offset);
    const type = input.readUInt32LE(offset + 4);
    const chunk = input.subarray(offset + 8, offset + 8 + length);
    if (chunk.length !== length) throw new Error("Onvolledig GLB-bestand.");
    if (type === 0x4e4f534a) json = JSON.parse(chunk.toString("utf8"));
    if (type === 0x004e4942) binary = chunk;
    offset += 8 + length;
  }
  const views = json?.bufferViews || [];
  if (!views.some(view => extensions.some(name => view.extensions?.[name]))) return null;
  await MeshoptDecoder.ready;
  const buffers = (json.buffers || []).map((buffer, index) => {
    if (!buffer.uri) return index === 0 ? binary : null;
    if (/^data:.*;base64,/.test(buffer.uri)) return Buffer.from(buffer.uri.split(",")[1], "base64");
    throw new Error("Externe buffers worden niet ondersteund voor GLB-thumbnails.");
  });
  function sliceBuffer(index, offset, length) {
    const buffer = buffers[index];
    if (!buffer || offset < 0 || length < 0 || offset + length > buffer.length) {
      throw new Error("Ongeldige GLB-buffer voor thumbnail.");
    }
    return buffer.subarray(offset, offset + length);
  }
  const chunks = [];
  let byteLength = 0;
  for (const view of views) {
    const compression = extensions.map(name => view.extensions?.[name]).find(Boolean);
    let data;
    if (compression) {
      data = Buffer.alloc(compression.count * compression.byteStride);
      MeshoptDecoder.decodeGltfBuffer(data, compression.count, compression.byteStride,
        sliceBuffer(compression.buffer, compression.byteOffset || 0, compression.byteLength),
        compression.mode, compression.filter || "NONE");
      for (const name of extensions) delete view.extensions[name];
      if (!Object.keys(view.extensions).length) delete view.extensions;
    } else {
      data = sliceBuffer(view.buffer, view.byteOffset || 0, view.byteLength);
    }
    view.buffer = 0;
    view.byteOffset = byteLength;
    view.byteLength = data.length;
    const padding = Buffer.alloc((4 - data.length % 4) % 4);
    chunks.push(data, padding);
    byteLength += data.length + padding.length;
  }
  json.buffers = [{ byteLength }];
  for (const key of ["extensionsUsed", "extensionsRequired"]) {
    if (json[key]) json[key] = json[key].filter(name => !extensions.includes(name));
  }
  const text = Buffer.from(JSON.stringify(json));
  const jsonChunk = Buffer.concat([text, Buffer.alloc((4 - text.length % 4) % 4, 0x20)]);
  const header = Buffer.alloc(20);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(28 + jsonChunk.length + byteLength, 8);
  header.writeUInt32LE(jsonChunk.length, 12);
  header.writeUInt32LE(0x4e4f534a, 16);
  const binaryHeader = Buffer.alloc(8);
  binaryHeader.writeUInt32LE(byteLength, 0);
  binaryHeader.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([header, jsonChunk, binaryHeader, ...chunks]);
}
