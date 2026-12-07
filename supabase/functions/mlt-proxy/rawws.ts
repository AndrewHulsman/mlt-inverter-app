// Minimal RFC 6455 WebSocket client over Deno.connectTls.
// Used because the edge runtime's built-in WebSocket client never completes the handshake with the MLT server
// (plain TCP/TLS to the same port works).
export class RawWS {
  onmessage: (data: Uint8Array, isText: boolean) => void = () => {};
  onclose: () => void = () => {};
  private conn!: Deno.TlsConn;
  private closed = false;
  private buf = new Uint8Array(0);
  private frag: Uint8Array[] = [];
  private fragText = false;

  static async connect(hostname: string, port: number, timeoutMs = 12000): Promise<RawWS> {
    const ws = new RawWS();
    const work = (async () => {
      ws.conn = await Deno.connectTls({ hostname, port });
      const key = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
      const req = `GET / HTTP/1.1\r\nHost: ${hostname}:${port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n` +
        `Sec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\nOrigin: https://www.mltinverters.com\r\n\r\n`;
      await ws.writeAll(new TextEncoder().encode(req));
      // read the HTTP response header
      let head = "";
      while (!head.includes("\r\n\r\n")) {
        const chunk = await ws.readChunk();
        if (!chunk) throw new Error("connection closed during handshake");
        ws.buf = concat(ws.buf, chunk);
        head = new TextDecoder().decode(ws.buf);
      }
      const end = indexOfCRLFCRLF(ws.buf);
      const status = head.split("\r\n")[0];
      if (!/ 101 /.test(status)) throw new Error("handshake failed: " + status);
      ws.buf = ws.buf.slice(end + 4);
      ws.readLoop();
      return ws;
    })();
    return await Promise.race([work, new Promise<never>((_, r) => setTimeout(() => r(new Error(`websocket ${port} open timeout`)), timeoutMs))]);
  }

  private async readChunk(): Promise<Uint8Array | null> {
    const b = new Uint8Array(65536);
    const n = await this.conn.read(b);
    return n === null ? null : b.slice(0, n);
  }
  private async writeAll(data: Uint8Array) {
    let off = 0;
    while (off < data.length) off += await this.conn.write(data.subarray(off));
  }

  private async readLoop() {
    try {
      while (!this.closed) {
        this.parseFrames();
        const chunk = await this.readChunk();
        if (!chunk) break;
        this.buf = concat(this.buf, chunk);
      }
    } catch { /* socket closed */ }
    this.closed = true;
    this.onclose();
  }

  private parseFrames() {
    for (;;) {
      const b = this.buf;
      if (b.length < 2) return;
      const fin = (b[0] & 0x80) !== 0, op = b[0] & 0x0f, masked = (b[1] & 0x80) !== 0;
      let len = b[1] & 0x7f, p = 2;
      if (len === 126) { if (b.length < 4) return; len = (b[2] << 8) | b[3]; p = 4; }
      else if (len === 127) { if (b.length < 10) return; len = Number(new DataView(b.buffer, b.byteOffset + 2, 8).getBigUint64(0)); p = 10; }
      let mask: Uint8Array | null = null;
      if (masked) { if (b.length < p + 4) return; mask = b.slice(p, p + 4); p += 4; }
      if (b.length < p + len) return;
      const payload = b.slice(p, p + len);
      if (mask) for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
      this.buf = b.slice(p + len);
      if (op === 0x8) { this.close(); return; }
      if (op === 0x9) { this.sendFrame(0xA, payload).catch(() => {}); continue; }
      if (op === 0xA) continue;
      if (op === 0x1 || op === 0x2) { this.frag = [payload]; this.fragText = op === 0x1; }
      else if (op === 0x0) this.frag.push(payload);
      if (fin) { const all = this.frag.reduce(concat, new Uint8Array(0)); this.frag = []; this.onmessage(all, this.fragText); }
    }
  }

  private async sendFrame(op: number, payload: Uint8Array) {
    const len = payload.length;
    const hdr = len < 126 ? new Uint8Array(2) : len < 65536 ? new Uint8Array(4) : new Uint8Array(10);
    hdr[0] = 0x80 | op;
    if (len < 126) hdr[1] = 0x80 | len;
    else if (len < 65536) { hdr[1] = 0x80 | 126; hdr[2] = len >> 8; hdr[3] = len & 255; }
    else { hdr[1] = 0x80 | 127; new DataView(hdr.buffer).setBigUint64(2, BigInt(len)); }
    const mask = crypto.getRandomValues(new Uint8Array(4));
    const body = new Uint8Array(len);
    for (let i = 0; i < len; i++) body[i] = payload[i] ^ mask[i & 3];
    await this.writeAll(concat(concat(hdr, mask), body));
  }

  async send(text: string) {
    if (this.closed) throw new Error("socket closed");
    await this.sendFrame(0x1, new TextEncoder().encode(text));
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.sendFrame(0x8, new Uint8Array([3, 232])).catch(() => {}).finally(() => { try { this.conn.close(); } catch { /* */ } });
  }
}

function concat(a: Uint8Array, b: Uint8Array) { const r = new Uint8Array(a.length + b.length); r.set(a); r.set(b, a.length); return r; }
function indexOfCRLFCRLF(b: Uint8Array) { for (let i = 0; i + 3 < b.length; i++) if (b[i] === 13 && b[i + 1] === 10 && b[i + 2] === 13 && b[i + 3] === 10) return i; return -1; }
