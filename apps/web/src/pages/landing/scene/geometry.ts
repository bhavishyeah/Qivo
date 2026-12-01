import { ExtrudeGeometry, Float32BufferAttribute, Shape, ShapeGeometry } from "three";

const BEVEL = 0.014;

function roundedRect(w: number, h: number, r: number): Shape {
  const x = -w / 2;
  const y = -h / 2;
  const shape = new Shape();
  shape.moveTo(x + r, y);
  shape.lineTo(x + w - r, y);
  shape.quadraticCurveTo(x + w, y, x + w, y + r);
  shape.lineTo(x + w, y + h - r);
  shape.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  shape.lineTo(x + r, y + h);
  shape.quadraticCurveTo(x, y + h, x, y + h - r);
  shape.lineTo(x, y + r);
  shape.quadraticCurveTo(x, y, x + r, y);
  return shape;
}

export type Slab = { body: ExtrudeGeometry; face: ShapeGeometry; faceZ: number };

const cache = new Map<string, Slab>();

/**
 * A thin rounded slab (card, QR tile, toggle track) plus a matching face for a texture.
 * Cached, so every card shares one geometry. Three uploads it once per renderer.
 */
export function getSlab(w: number, h: number, r: number, depth: number): Slab {
  const key = `${w}x${h}x${r}x${depth}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const shape = roundedRect(w, h, r);
  const body = new ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: BEVEL,
    bevelSize: BEVEL,
    bevelSegments: 3,
    curveSegments: 10,
  });
  body.translate(0, 0, -depth / 2);

  const face = new ShapeGeometry(shape, 10);
  const position = face.getAttribute("position");
  const uv: number[] = [];
  for (let i = 0; i < position.count; i += 1) uv.push(position.getX(i) / w + 0.5, position.getY(i) / h + 0.5);
  face.setAttribute("uv", new Float32BufferAttribute(uv, 2));

  const slab = { body, face, faceZ: depth / 2 + BEVEL + 0.002 };
  cache.set(key, slab);
  return slab;
}
