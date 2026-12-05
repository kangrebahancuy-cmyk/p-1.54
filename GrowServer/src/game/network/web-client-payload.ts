/**
 * CreativeGrowtopia web client payload obfuscation.
 *
 * The browser build (client.wasm) XORs every packet it sends with the 17 byte
 * key `-_-.PAWG69420.-_-` (repeating), message type included. Server -> client
 * packets are plain, so only incoming data has to be decoded. Desktop/vanilla
 * clients keep sending plaintext and pass through untouched.
 */
const WEB_CLIENT_XOR_KEY = new TextEncoder().encode("-_-.PAWG69420.-_-");

/** NET_MESSAGE types a client may send: generic text, game message, game packet. */
const CLIENT_MESSAGE_TYPES = new Set([2, 3, 4]);

function readTypeLE(data: Uint8Array, key?: Uint8Array): number {
  let type = 0;
  for (let i = 0; i < 4; i++) {
    const b = key ? data[i]! ^ key[i % key.length]! : data[i]!;
    type |= b << (8 * i);
  }
  return type >>> 0;
}

/**
 * Returns the plaintext payload. If `data` is already a valid client message
 * it is returned as-is; if it only becomes valid after the web client XOR, a
 * decoded copy is returned (text messages get their trailing byte zeroed: the
 * web client sends one uninitialised byte after the text).
 */
export function decodeWebClientPayload(data: Uint8Array): Uint8Array {
  if (data.length < 4) return data;
  if (CLIENT_MESSAGE_TYPES.has(readTypeLE(data))) return data;

  const xoredType = readTypeLE(data, WEB_CLIENT_XOR_KEY);
  if (!CLIENT_MESSAGE_TYPES.has(xoredType)) return data;

  const out = new Uint8Array(data.length);
  for (let i = 0; i < data.length; i++) {
    out[i] = data[i]! ^ WEB_CLIENT_XOR_KEY[i % WEB_CLIENT_XOR_KEY.length]!;
  }
  if ((xoredType === 2 || xoredType === 3) && out.length > 4) {
    out[out.length - 1] = 0;
  }
  return out;
}
