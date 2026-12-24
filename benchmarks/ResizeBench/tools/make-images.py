#!/usr/bin/env python3
"""Draws the pictures of the workloads: soft gradients with a few shapes, in the sizes and aspect ratios of photos."""
import math
import random
import struct
import zlib
from pathlib import Path

SIZES = [(960, 640), (800, 800), (640, 960), (1200, 500), (960, 540), (720, 540), (600, 800), (1000, 667)]


def chunk(kind, data):
    return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))


def draw(width, height, seed):
    source = random.Random(seed)
    base = [source.randrange(40, 200) for _ in range(3)]
    slope = [source.randrange(-90, 90) for _ in range(3)]
    circles = [(source.randrange(width), source.randrange(height), source.randrange(60, 220),
                [source.randrange(-50, 50) for _ in range(3)]) for _ in range(7)]
    rows = bytearray()
    for y in range(height):
        spans = []
        for cx, cy, radius, tint in circles:
            if abs(y - cy) < radius:
                half = math.isqrt(radius * radius - (y - cy) ** 2)
                spans.append((max(0, cx - half), min(width, cx + half), tint))
        edges = sorted({0, width, *(x for start, end, _ in spans for x in (start, end))})
        rows.append(2 if y else 0)
        row = bytearray()
        for left, right in zip(edges, edges[1:]):
            color = [base[i] + slope[i] * y // height for i in range(3)]
            for start, end, tint in spans:
                if start <= left < end:
                    color = [color[i] + tint[i] for i in range(3)]
            row += bytes(max(0, min(255, value)) for value in color) * (right - left)
        previous = draw.previous if y else bytes(len(row))
        rows += bytes((a - b) & 255 for a, b in zip(row, previous)) if y else row
        draw.previous = row
    header = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(bytes(rows), 9)) + chunk(b"IEND", b"")


images = Path(__file__).resolve().parent.parent / "workloads" / "images"
(images / "small").mkdir(parents=True, exist_ok=True)
for index, (width, height) in enumerate(SIZES, 1):
    (images / f"{index}.png").write_bytes(draw(width, height, index))
for index in range(1, 25):
    (images / "small" / f"{index}.png").write_bytes(draw(400, 300, 100 + index))
