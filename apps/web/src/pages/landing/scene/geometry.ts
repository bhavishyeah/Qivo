import { ExtrudeGeometry, Float32BufferAttribute, Shape, ShapeGeometry } from "three";

export const CARD_W = 1.5;
export const CARD_H = 2;
const RADIUS = 0.13;
const DEPTH = 0.06;
const BEVEL = 0.014;

/** Z of the printed face, just in front of the bevelled body. */
export const FACE_Z = DEPTH / 2 + BEVEL + 0.002;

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

export type CardGeometry = { body: ExtrudeGeometry; face: ShapeGeometry };

let cached: CardGeometry | null = null;

/** One shared pair of geometries for every card. Three uploads it once per renderer. */
export function getCardGeometry(): CardGeometry {
  if (cached) return cached;
  const shape = roundedRect(CARD_W, CARD_H, RADIUS);
  const body = new ExtrudeGeometry(shape, {
    depth: DEPTH,
    bevelEnabled: true,
    bevelThickness: BEVEL,
    bevelSize: BEVEL,
    bevelSegments: 3,
    curveSegments: 10,
  });
  body.translate(0, 0, -DEPTH / 2);

  const face = new ShapeGeometry(shape, 10);
  const position = face.getAttribute("position");
  const uv: number[] = [];
  for (let i = 0; i < position.count; i += 1) {
    uv.push(position.getX(i) / CARD_W + 0.5, position.getY(i) / CARD_H + 0.5);
  }
  face.setAttribute("uv", new Float32BufferAttribute(uv, 2));

  cached = { body, face };
  return cached;
}
