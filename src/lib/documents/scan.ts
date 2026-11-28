/**
 * Scanner de documents (dans le navigateur, sans envoi de la photo d'origine) :
 * - repérage des quatre coins de la feuille sur la photo ;
 * - redressement (perspective) pour obtenir une page bien droite ;
 * - filtres : couleur, gris, noir et blanc (texte net, fond blanc).
 * Fonctions pures sur des pixels RGBA : testables sans navigateur.
 */

export type Pixels = { data: Uint8ClampedArray; width: number; height: number };
export type Point = { x: number; y: number };
/** Coins dans l'ordre : haut gauche, haut droite, bas droite, bas gauche. */
export type Quad = [Point, Point, Point, Point];
export type ScanFilter = "color" | "gray" | "bw";

/** Coins par défaut : légèrement en retrait des bords de la photo. */
export function insetQuad(width: number, height: number, ratio = 0.05): Quad {
  const dx = width * ratio;
  const dy = height * ratio;
  return [
    { x: dx, y: dy },
    { x: width - dx, y: dy },
    { x: width - dx, y: height - dy },
    { x: dx, y: height - dy },
  ];
}

function luminance(data: Uint8ClampedArray, index: number) {
  return 0.299 * data[index] + 0.587 * data[index + 1] + 0.114 * data[index + 2];
}

/** Seuil d'Otsu : sépare au mieux les pixels clairs (la feuille) du fond. */
export function otsuThreshold(gray: Uint8Array): number {
  const histogram = new Array<number>(256).fill(0);
  for (const value of gray) histogram[value] += 1;
  const total = gray.length;
  let sum = 0;
  for (let i = 0; i < 256; i += 1) sum += i * histogram[i];
  let sumBackground = 0;
  let weightBackground = 0;
  let best = 0;
  let threshold = 128;
  for (let i = 0; i < 256; i += 1) {
    weightBackground += histogram[i];
    if (weightBackground === 0) continue;
    const weightForeground = total - weightBackground;
    if (weightForeground === 0) break;
    sumBackground += i * histogram[i];
    const meanBackground = sumBackground / weightBackground;
    const meanForeground = (sum - sumBackground) / weightForeground;
    const between = weightBackground * weightForeground * (meanBackground - meanForeground) ** 2;
    if (between > best) {
      best = between;
      threshold = i;
    }
  }
  return threshold;
}

/**
 * Coins de la feuille : la plus grande zone claire de la photo (réduite à
 * ~320 px), dont on prend les points extrêmes. Sans zone plausible (feuille
 * trop petite, ou toute la photo), coins par défaut : la gérante les ajuste.
 */
export function detectDocumentQuad(image: Pixels): { quad: Quad; found: boolean } {
  const { width, height } = image;
  const scale = Math.min(1, 320 / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const gray = new Uint8Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const sy = Math.min(height - 1, Math.floor(y / scale));
    for (let x = 0; x < w; x += 1) {
      const sx = Math.min(width - 1, Math.floor(x / scale));
      gray[y * w + x] = luminance(image.data, (sy * width + sx) * 4);
    }
  }
  const threshold = otsuThreshold(gray);
  // Plus grande zone claire d'un seul tenant (parcours en largeur).
  const seen = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let best: number[] = [];
  for (let start = 0; start < w * h; start += 1) {
    if (seen[start] || gray[start] <= threshold) continue;
    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    seen[start] = 1;
    const members: number[] = [];
    while (head < tail) {
      const index = queue[head++];
      members.push(index);
      const x = index % w;
      const y = (index - x) / w;
      const neighbours = [
        x > 0 ? index - 1 : -1,
        x < w - 1 ? index + 1 : -1,
        y > 0 ? index - w : -1,
        y < h - 1 ? index + w : -1,
      ];
      for (const next of neighbours) {
        if (next < 0 || seen[next] || gray[next] <= threshold) continue;
        seen[next] = 1;
        queue[tail++] = next;
      }
    }
    if (members.length > best.length) best = members;
  }
  const share = best.length / (w * h);
  if (share < 0.15 || share > 0.97) return { quad: insetQuad(width, height), found: false };
  let tl = best[0];
  let tr = best[0];
  let br = best[0];
  let bl = best[0];
  const sumOf = (i: number) => (i % w) + Math.floor(i / w);
  const diffOf = (i: number) => (i % w) - Math.floor(i / w);
  for (const index of best) {
    if (sumOf(index) < sumOf(tl)) tl = index;
    if (sumOf(index) > sumOf(br)) br = index;
    if (diffOf(index) > diffOf(tr)) tr = index;
    if (diffOf(index) < diffOf(bl)) bl = index;
  }
  const point = (index: number): Point => ({
    x: Math.min(width, ((index % w) + 0.5) / scale),
    y: Math.min(height, (Math.floor(index / w) + 0.5) / scale),
  });
  return { quad: [point(tl), point(tr), point(br), point(bl)], found: true };
}

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/** Taille de la page redressée (côté le plus long limité à `maxSide`). */
export function outputSize(quad: Quad, maxSide = 1800) {
  const width = Math.max(distance(quad[0], quad[1]), distance(quad[3], quad[2]));
  const height = Math.max(distance(quad[0], quad[3]), distance(quad[1], quad[2]));
  const scale = Math.min(1, maxSide / Math.max(width, height, 1));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/**
 * Homographie qui envoie le rectangle (0,0)-(w,h) sur le quadrilatère : pour
 * chaque pixel de la page redressée, l'endroit où le lire dans la photo.
 */
export function homography(quad: Quad, width: number, height: number) {
  const source = [
    [0, 0],
    [width, 0],
    [width, height],
    [0, height],
  ];
  // Système 8×8 : a b c d e f g h, avec x' = (ax+by+c)/(gx+hy+1), y' = (dx+ey+f)/(gx+hy+1).
  const matrix: number[][] = [];
  const vector: number[] = [];
  for (let i = 0; i < 4; i += 1) {
    const [x, y] = source[i];
    const { x: u, y: v } = quad[i];
    matrix.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    vector.push(u);
    matrix.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    vector.push(v);
  }
  const solved = solve(matrix, vector);
  return (x: number, y: number): Point => {
    const [a, b, c, d, e, f, g, h] = solved;
    const z = g * x + h * y + 1;
    return { x: (a * x + b * y + c) / z, y: (d * x + e * y + f) / z };
  };
}

/** Élimination de Gauss avec pivot partiel. */
function solve(matrix: number[][], vector: number[]): number[] {
  const n = vector.length;
  const a = matrix.map((row, i) => [...row, vector[i]]);
  for (let col = 0; col < n; col += 1) {
    let pivot = col;
    for (let row = col + 1; row < n; row += 1)
      if (Math.abs(a[row][col]) > Math.abs(a[pivot][col])) pivot = row;
    [a[col], a[pivot]] = [a[pivot], a[col]];
    const value = a[col][col] || 1e-12;
    for (let k = col; k <= n; k += 1) a[col][k] /= value;
    for (let row = 0; row < n; row += 1) {
      if (row === col) continue;
      const factor = a[row][col];
      for (let k = col; k <= n; k += 1) a[row][k] -= factor * a[col][k];
    }
  }
  return a.map((row) => row[n]);
}

/** Page redressée : chaque pixel lu dans la photo (interpolation bilinéaire). */
export function warpPerspective(image: Pixels, quad: Quad, maxSide = 1800): Pixels {
  const { width, height } = outputSize(quad, maxSide);
  const map = homography(quad, width, height);
  const out = new Uint8ClampedArray(width * height * 4);
  const src = image.data;
  const sw = image.width;
  const sh = image.height;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const { x: u, y: v } = map(x + 0.5, y + 0.5);
      const x0 = Math.min(sw - 1, Math.max(0, Math.floor(u - 0.5)));
      const y0 = Math.min(sh - 1, Math.max(0, Math.floor(v - 0.5)));
      const x1 = Math.min(sw - 1, x0 + 1);
      const y1 = Math.min(sh - 1, y0 + 1);
      const fx = Math.min(1, Math.max(0, u - 0.5 - x0));
      const fy = Math.min(1, Math.max(0, v - 0.5 - y0));
      const target = (y * width + x) * 4;
      for (let c = 0; c < 3; c += 1) {
        const top = src[(y0 * sw + x0) * 4 + c] * (1 - fx) + src[(y0 * sw + x1) * 4 + c] * fx;
        const bottom = src[(y1 * sw + x0) * 4 + c] * (1 - fx) + src[(y1 * sw + x1) * 4 + c] * fx;
        out[target + c] = top * (1 - fy) + bottom * fy;
      }
      out[target + 3] = 255;
    }
  }
  return { data: out, width, height };
}

/** Rotation d'un quart de tour vers la droite. */
export function rotateQuarter(image: Pixels): Pixels {
  const { width, height, data } = image;
  const out = new Uint8ClampedArray(data.length);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const from = (y * width + x) * 4;
      const to = (x * height + (height - 1 - y)) * 4;
      out[to] = data[from];
      out[to + 1] = data[from + 1];
      out[to + 2] = data[from + 2];
      out[to + 3] = data[from + 3];
    }
  }
  return { data: out, width: height, height: width };
}

/**
 * Filtres : « gray » (niveaux de gris) ; « bw » (noir et blanc par seuil
 * local : le texte reste net même avec une ombre sur la feuille).
 */
export function applyFilter(image: Pixels, filter: ScanFilter): Pixels {
  if (filter === "color") return image;
  const { width, height, data } = image;
  const gray = new Uint8Array(width * height);
  for (let i = 0; i < gray.length; i += 1) gray[i] = luminance(data, i * 4);
  const out = new Uint8ClampedArray(data.length);
  if (filter === "gray") {
    for (let i = 0; i < gray.length; i += 1) {
      out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = gray[i];
      out[i * 4 + 3] = 255;
    }
    return { data: out, width, height };
  }
  // Moyenne locale par image intégrale ; un pixel nettement plus sombre que ses voisins est du texte.
  const integral = new Float64Array((width + 1) * (height + 1));
  for (let y = 0; y < height; y += 1) {
    let row = 0;
    for (let x = 0; x < width; x += 1) {
      row += gray[y * width + x];
      integral[(y + 1) * (width + 1) + x + 1] = integral[y * (width + 1) + x + 1] + row;
    }
  }
  const radius = Math.max(8, Math.round(Math.min(width, height) / 40));
  for (let y = 0; y < height; y += 1) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(height, y + radius + 1);
    for (let x = 0; x < width; x += 1) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(width, x + radius + 1);
      const area = (x1 - x0) * (y1 - y0);
      const total =
        integral[y1 * (width + 1) + x1] -
        integral[y0 * (width + 1) + x1] -
        integral[y1 * (width + 1) + x0] +
        integral[y0 * (width + 1) + x0];
      const value = gray[y * width + x] < (total / area) * 0.88 ? 0 : 255;
      const i = (y * width + x) * 4;
      out[i] = out[i + 1] = out[i + 2] = value;
      out[i + 3] = 255;
    }
  }
  return { data: out, width, height };
}
