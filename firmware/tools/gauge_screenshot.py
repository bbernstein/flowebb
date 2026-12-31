"""Save what the LCD shows as a PNG.

Usage (from firmware/):
  ~/.platformio/penv/bin/python tools/gauge_screenshot.py PORT OUT.png [WAIT_S [KEY]]

Opening the port restarts the board, so this waits WAIT_S seconds (default 5)
before the capture. Use about 40 to see the real screens: after joining Wi-Fi
the board shows its QR code for 20 seconds first.

KEY is sent before the capture: 1 for the tide or 2 for the moon with made-up
data, 0 for the normal screens. The pairing screen is captured with PIN
00000000 and the QR code with a made-up link, never the real ones.

A restart may count as unplugging. Three in a row within 10 seconds of starting
open Wi-Fi pairing (the old Wi-Fi comes back after 15 minutes if nobody pairs),
so don't stop this script early over and over.
"""
import struct
import sys
import time
import zlib

import serial

SIZE = 240


def png(rows):
    def chunk(kind, data):
        body = kind + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body))

    head = struct.pack(">IIBBBBB", SIZE, SIZE, 8, 2, 0, 0, 0)
    raw = b"".join(b"\0" + r for r in rows)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", head)
            + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b""))


def pixel(x, y, hi, lo):
    if (x - 119.5) ** 2 + (y - 119.5) ** 2 > 120 ** 2:
        return b"\x80\x80\x80"  # outside the round glass
    v = hi << 8 | lo
    return bytes(((v >> 11) * 255 // 31, (v >> 5 & 63) * 255 // 63, (v & 31) * 255 // 31))


def main():
    port = serial.Serial()
    port.port, port.baudrate, port.timeout = sys.argv[1], 115200, 30
    port.dtr = port.rts = False
    port.open()
    time.sleep(float(sys.argv[3]) if len(sys.argv) > 3 else 5)
    if len(sys.argv) > 4:
        port.write(sys.argv[4].encode())
        time.sleep(1.5)
    port.reset_input_buffer()
    port.write(b"s")
    log = port.read_until(b"\nFRAME\n")
    data = port.read(SIZE * SIZE * 2)
    if len(data) != SIZE * SIZE * 2:
        sys.exit(f"short frame: {len(data)} bytes after {log!r}")
    rows = [b"".join(pixel(x, y, *data[(y * SIZE + x) * 2:][:2]) for x in range(SIZE))
            for y in range(SIZE)]
    with open(sys.argv[2], "wb") as f:
        f.write(png(rows))


main()
