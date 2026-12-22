/**
 * 101 Okey Pro - Lightweight Zero-Dependency RFC-6455 WebSocket Engine
 * Harici 'ws' veya npm paketlerine ihtiyaç duymadan saf Node.js ile çalışır.
 */

import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';

export class SimpleWebSocketConnection extends EventEmitter {
  constructor(socket) {
    super();
    this.socket = socket;
    this.buffer = Buffer.alloc(0);
    this.isClosed = false;

    this.socket.on('data', chunk => this.handleData(chunk));
    this.socket.on('close', () => {
      this.isClosed = true;
      this.emit('close');
    });
    this.socket.on('error', err => {
      this.isClosed = true;
      // İstemcinin sekme kapatması (ECONNRESET/EPIPE) durumunda sürecin çökmesini engelle
      if (this.listenerCount('error') > 0) {
        this.emit('error', err);
      }
    });
  }

  handleData(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);

    while (this.buffer.length >= 2) {
      const firstByte = this.buffer[0];
      const secondByte = this.buffer[1];

      const fin = (firstByte & 0x80) !== 0;
      const opcode = firstByte & 0x0f;
      const isMasked = (secondByte & 0x80) !== 0;
      let payloadLength = secondByte & 0x7f;

      let offset = 2;

      if (payloadLength === 126) {
        if (this.buffer.length < 4) return;
        payloadLength = this.buffer.readUInt16BE(2);
        offset = 4;
      } else if (payloadLength === 127) {
        if (this.buffer.length < 10) return;
        payloadLength = Number(this.buffer.readBigUInt64BE(2));
        offset = 10;
      }

      const maskLength = isMasked ? 4 : 0;
      const totalFrameSize = offset + maskLength + payloadLength;

      if (this.buffer.length < totalFrameSize) {
        return; // Verinin tamamı henüz gelmedi
      }

      let maskKey = null;
      if (isMasked) {
        maskKey = this.buffer.slice(offset, offset + 4);
        offset += 4;
      }

      let payload = this.buffer.slice(offset, offset + payloadLength);
      if (isMasked && maskKey) {
        const unmasked = Buffer.alloc(payloadLength);
        for (let i = 0; i < payloadLength; i++) {
          unmasked[i] = payload[i] ^ maskKey[i % 4];
        }
        payload = unmasked;
      }

      // Buffer'dan işlenen çerçeveyi çıkar
      this.buffer = this.buffer.slice(totalFrameSize);

      // Opcode işlemleri
      if (opcode === 0x8) {
        // Close frame
        this.close();
      } else if (opcode === 0x9) {
        // Ping -> Pong gönder
        this.sendPong(payload);
      } else if (opcode === 0x1) {
        // Text frame
        const text = payload.toString('utf8');
        this.emit('message', text);
      }
    }
  }

  send(data) {
    if (this.isClosed || !this.socket.writable) return;
    const payload = Buffer.from(typeof data === 'string' ? data : JSON.stringify(data), 'utf8');
    const length = payload.length;

    let header;
    if (length <= 125) {
      header = Buffer.alloc(2);
      header[0] = 0x81; // FIN + text opcode
      header[1] = length;
    } else if (length <= 65535) {
      header = Buffer.alloc(4);
      header[0] = 0x81;
      header[1] = 126;
      header.writeUInt16BE(length, 2);
    } else {
      header = Buffer.alloc(10);
      header[0] = 0x81;
      header[1] = 127;
      header.writeBigUInt64BE(BigInt(length), 2);
    }

    try {
      this.socket.write(Buffer.concat([header, payload]));
    } catch (e) {
      console.warn('Socket write error:', e);
    }
  }

  sendPong(payload) {
    if (this.isClosed || !this.socket.writable) return;
    const header = Buffer.alloc(2);
    header[0] = 0x8a; // FIN + Pong
    header[1] = payload.length;
    this.socket.write(Buffer.concat([header, payload]));
  }

  close() {
    if (this.isClosed) return;
    this.isClosed = true;
    try {
      const closeFrame = Buffer.from([0x88, 0x00]);
      this.socket.write(closeFrame);
      this.socket.end();
    } catch (e) {}
  }
}

export class SimpleWebSocketServer extends EventEmitter {
  constructor(httpServer) {
    super();
    this.httpServer = httpServer;
    this.httpServer.on('upgrade', (req, socket, head) => {
      this.handleUpgrade(req, socket, head);
    });
  }

  handleUpgrade(req, socket, head) {
    socket.on('error', () => {
      try { socket.destroy(); } catch (e) {}
    });

    const key = req.headers['sec-websocket-key'];
    if (!key || req.headers['upgrade']?.toLowerCase() !== 'websocket') {
      socket.destroy();
      return;
    }

    const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
    const accept = crypto.createHash('sha1').update(key + GUID).digest('base64');

    const responseHeaders = [
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${accept}`
    ];

    socket.write(responseHeaders.join('\r\n') + '\r\n\r\n');

    const ws = new SimpleWebSocketConnection(socket);
    this.emit('connection', ws, req);
  }
}
