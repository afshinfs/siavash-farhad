// Rasterize the displayed river lines on the same native grid as the classes.
// A one-cell stroke conservatively protects cells even on diagonal reaches.
export function mapRiverCells(grid, rivers) {
  const { width, height } = grid.dimensions || grid;
  const transform = grid.affineTransform || grid.transform;
  const epsg = Number((grid.crsCode || grid.crs).split(':').pop());
  const utm = '+proj=utm +zone=' + (epsg % 100) + (epsg >= 32700 ? ' +south' : '') + ' +datum=WGS84 +units=m';
  const projection = window.proj4('EPSG:4326', utm);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (const { geometry } of rivers) {
    const lines = geometry.type === 'MultiLineString' ? geometry.coordinates : [geometry.coordinates];
    for (const line of lines) {
      line.forEach((point, i) => {
        const [x, y] = projection.forward(point);
        ctx[i === 0 ? 'moveTo' : 'lineTo'](
          (x - transform.translateX) / transform.scaleX,
          (y - transform.translateY) / transform.scaleY,
        );
      });
    }
  }
  ctx.stroke();
  const rgba = ctx.getImageData(0, 0, width, height).data;
  return Uint8Array.from({ length: width * height }, (_, i) => Number(rgba[4 * i + 3] > 0));
}

export function fillDryPatches(values, width, height, riverCells, noRisk) {
  const maxPatchCells = 8;
  const isPatchCell = i => noRisk ? noRisk[i] === 1 : values[i] === 0;
  let pixels = values;
  let filled = 0;
  // A patch includes cells that meet along an edge or at a corner.
  for (let start = 0; start < values.length; start++) {
    if (!isPatchCell(start)) continue;
    const patch = new Set([start]);
    const boundary = new Set();
    let enclosed = true;
    scan: for (const i of patch) {
      const x = i % width, y = Math.floor(i / width);
      if (x === 0 || x === width - 1 || y === 0 || y === height - 1) {
        enclosed = false;
        break;
      }
      for (let row = y - 1; row <= y + 1; row++) {
        for (let col = x - 1; col <= x + 1; col++) {
          const j = row * width + col;
          const value = values[j];
          if (riverCells[j] || (!isPatchCell(j) && !Number.isFinite(value))) {
            enclosed = false;
            break scan;
          }
          if (isPatchCell(j)) {
            patch.add(j);
            // Only the first cell counts the patch. Stop scanning when it exceeds the size limit.
            if (j < start || patch.size > maxPatchCells) {
              enclosed = false;
              break scan;
            }
          } else {
            boundary.add(j);
          }
        }
      }
    }
    if (!enclosed) continue;
    const counts = new Map();
    for (const j of boundary) {
      const value = values[j];
      counts.set(value, (counts.get(value) || 0) + 1);
    }
    let winner = 0, best = 0, tied = false;
    for (const [value, count] of counts) {
      if (count > best) {
        winner = value;
        best = count;
        tied = false;
      } else if (count === best) tied = true;
    }
    if (tied || winner <= 0) continue;
    if (pixels === values) pixels = values.slice();
    for (const i of patch) pixels[i] = winner;
    filled += patch.size;
  }
  return { pixels, filled };
}

// Reproject the display pixels to Web Mercator. The source canvas and exported
// GeoTIFF retain the native grid. Nearest-neighbour keeps categorical colours.
function rasterImage(canvas, grid, projection, [west, south, east, north], stripeColor) {
  const source = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
  const image = document.createElement('canvas');
  const scale = stripeColor ? Math.max(4, 384 / Math.max(canvas.width, canvas.height)) : 2;
  image.width = Math.min(1024, Math.ceil(canvas.width * scale));
  image.height = Math.min(1024, Math.ceil(canvas.height * scale));
  const context = image.getContext('2d');
  const target = context.createImageData(image.width, image.height);
  const t = grid.affineTransform || grid.transform;
  for (let row = 0; row < image.height; row++) {
    const y = north - (row + 0.5) * (north - south) / image.height;
    for (let col = 0; col < image.width; col++) {
      const x = west + (col + 0.5) * (east - west) / image.width;
      const [easting, northing] = projection.inverse([x, y]);
      const i = Math.floor((easting - t.translateX) / t.scaleX);
      const j = Math.floor((northing - t.translateY) / t.scaleY);
      if (i < 0 || i >= canvas.width || j < 0 || j >= canvas.height) continue;
      const offset = (j * canvas.width + i) * 4;
      const rgba = source.data.subarray(offset, offset + 4);
      const pixel = (row * image.width + col) * 4;
      if (stripeColor && rgba[3] && stripeColor.every((value, channel) => rgba[channel] === value)) {
        const white = (row + col) % 8 < 4;
        target.data.set(white ? [255, 255, 255, 255] : [...stripeColor, 255], pixel);
      } else target.data.set(rgba, pixel);
    }
  }
  context.putImageData(target, 0, 0);
  return image.toDataURL();
}

export function createRasterOverlay({canvas, grid, stripeColor}, opacity) {
  const { L, proj4 } = window;
  const t = grid.affineTransform || grid.transform;
  const epsg = Number((grid.crsCode || grid.crs).split(':').pop());
  const utm = '+proj=utm +zone=' + (epsg % 100) + (epsg >= 32700 ? ' +south' : '') + ' +datum=WGS84 +units=m';
  const projection = proj4(utm, 'EPSG:3857');
  const x = t.translateX, y = t.translateY;
  const right = x + canvas.width * t.scaleX, bottom = y + canvas.height * t.scaleY;
  const corners = [[x, y], [right, y], [right, bottom], [x, bottom]].map(point => projection.forward(point));
  const xs = corners.map(point => point[0]), ys = corners.map(point => point[1]);
  const extent = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  if (!extent.every(Number.isFinite)) throw new Error('Invalid map extent.');
  const [west, south, east, north] = extent;
  const bounds = L.latLngBounds([
    L.CRS.EPSG3857.unproject(L.point(west, south)),
    L.CRS.EPSG3857.unproject(L.point(east, north)),
  ]);
  return L.imageOverlay(rasterImage(canvas, grid, projection, extent, stripeColor), bounds, {
    opacity, className: 'study-area-raster',
  });
}

export function showStudyArea(parent, grid, canvas = parent.querySelector(':scope > canvas'), { rivers = null, stripeColor } = {}) {
  let view = parent.querySelector(':scope > study-area-map');
  if (view && view.grid !== grid) {
    if (canvas && view.contains(canvas)) {
      canvas.hidden = false;
      view.before(canvas);
    }
    view.remove();
    view = null;
  }
  if (!view) {
    view = document.createElement('study-area-map');
    view.grid = grid;
    view.setAttribute('aria-label', canvas?.getAttribute('aria-label') || 'Study area');
    if (canvas) {
      canvas.before(view);
      view.append(canvas);
    } else parent.append(view);
  }
  view.canvas = canvas;
  view.rivers = rivers;
  view.stripeColor = stripeColor;
  view.setAttribute('aria-label', canvas?.getAttribute('aria-label') || 'Study area');
  view.revision = (view.revision || 0) + 1;
  if (view.isConnected) view.dispatchEvent(new Event('study-raster-updated', {bubbles: true}));
}

export function appendRiverLegend(legend, rivers) {
  if (!rivers?.length) return;
  const item = document.createElement('span'), swatch = document.createElement('i');
  swatch.className = 'river-legend-line';
  item.append(swatch, 'River');
  legend.append(item);
}

const worldCover = [
  ['Tree cover','#006400'], ['Shrubland','#ffbb22'], ['Grassland','#ffff4c'],
  ['Cropland','#f096ff'], ['Built-up','#fa0000'], ['Bare or sparse vegetation','#b4b4b4'],
  ['Snow and ice','#f0f0f0'], ['Permanent water','#0064c8'], ['Herbaceous wetland','#0096a0'],
  ['Mangroves','#00cf75'], ['Moss and lichen','#fae6a0'],
];
const soil = [
  ['A · High infiltration','#50b4eb'], ['B · Moderate infiltration','#64be64'],
  ['C · Slow infiltration','#ebb93c'], ['D · Very slow infiltration','#af5541'],
];

export function presentClasses(entries, pixels) {
  const colors = new Set();
  for(let i=0;i<pixels.length;i+=4) {
    if (pixels[i+3]) colors.add(pixels[i]*65536+pixels[i+1]*256+pixels[i+2]);
  }
  return entries.filter(([,color])=>colors.has(Number.parseInt(color.slice(1),16)));
}
const directions = ['Outlet','East','Southeast','South','Southwest','West','Northwest','North','Northeast'];
const directionColors = ['#8e8e8e','#d73027','#fc8d59','#fee090','#91cf60','#1a9850','#3288bd','#5149a4','#b358a5'];
const fmt = value => value.toLocaleString(undefined,{maximumSignificantDigits:4});

export function rangeLegend(min, max, unit, start='#285752', end='#e6e0a2', log=false) {
  const legend = document.createElement('span');
  legend.className = 'range-legend';
  const bar = document.createElement('span');
  bar.className = 'range-bar';
  bar.style.background = min === max ? 'color-mix(in srgb,'+start+' 50%, '+end+')' : 'linear-gradient(to right,'+start+','+end+')';
  const ticks = document.createElement('span');
  ticks.className = 'range-ticks';
  const mid = log ? min + Math.expm1(Math.log1p(max-min)/2) : (min+max)/2;
  for (const value of min === max ? [min] : [min,mid,max]) {
    const label = document.createElement('span');
    label.textContent = fmt(value);
    ticks.append(label);
  }
  legend.append(unit + (log ? ' · logarithmic scale' : ''),bar,ticks);
  return legend;
}

function categoricalLegend(entries) {
  const legend = document.createElement('div');
  legend.className = 'map-legend';
  for (const [label,color] of entries) {
    const item = document.createElement('span'), swatch = document.createElement('i');
    swatch.style.backgroundColor=color;
    item.append(swatch,label);
    legend.append(item);
  }
  return legend;
}

export function appendRasterCard(container, product, { label, width, height, grid, url, filename }) {
  const card = document.createElement('section');
  card.className = 'raster-card';

  const heading = document.createElement('h4');
  heading.textContent = label;
  heading.id = container.id + '-' + product.name + '-title';
  card.setAttribute('aria-labelledby', heading.id);
  card.append(heading);

  const { min, max, validCells, unit } = product.summary;
  if (validCells) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', label + ' raster preview');
    const pixels = new Uint8ClampedArray(product.preview);
    canvas.getContext('2d').putImageData(new ImageData(pixels, width, height), 0, 0);
    card.append(canvas);
    const categories = product.name === 'lulc' ? presentClasses(worldCover,pixels) : product.name === 'hsg_proxy' ? presentClasses(soil,pixels)
      : product.name === 'flow_direction' ? directions.map((label,i)=>[label,directionColors[i]])
      : ['building_presence_proxy','building_footprint_mask'].includes(product.name)
        ? [['No mapped building','#285752'],['Building present','#e6e0a2']] : null;
    card.append(categories ? categoricalLegend(categories) : rangeLegend(min,max,unit || label,undefined,undefined,product.name === 'flowacc'));
    showStudyArea(card, grid, canvas);
  }
  const summary = document.createElement('p');
  summary.className = 'ee-help';
  const format = value => value.toLocaleString(undefined, { maximumSignificantDigits: 5 });
  summary.textContent = validCells
    ? (min === max ? format(min) : format(min) + ' to ' + format(max)) +
      (unit ? ' ' + unit : '') + ' · ' + validCells.toLocaleString() + ' valid cells'
    : 'No valid cells on this grid.';
  card.append(summary);

  if (url) {
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.textContent = 'Download GeoTIFF';
    link.setAttribute('aria-label', 'Download ' + label + ' GeoTIFF');
    card.append(link);
  }

  container.append(card);
}
