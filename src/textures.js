import * as THREE from 'three';

// 确定性伪随机生成器，确保每张贴图细节丰富且稳定可复现
function createRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// 2D 平滑值噪声与 FBM，用于墙渍、霉斑、锈迹、潮湿积水与水泥颗粒
function createNoise2D(seed) {
  const rng = createRng(seed);
  const size = 64;
  const grid = new Float32Array(size * size);
  for (let i = 0; i < grid.length; i++) grid[i] = rng();

  const sample = (x, y) => {
    const xi = ((Math.floor(x) % size) + size) % size;
    const yi = ((Math.floor(y) % size) + size) % size;
    const xf = x - Math.floor(x);
    const yf = y - Math.floor(y);
    const u = xf * xf * (3 - 2 * xf);
    const v = yf * yf * (3 - 2 * yf);
    const x1 = (xi + 1) % size;
    const y1 = (yi + 1) % size;
    const a = grid[yi * size + xi];
    const b = grid[yi * size + x1];
    const c = grid[y1 * size + xi];
    const d = grid[y1 * size + x1];
    return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
  };

  return (x, y, octaves = 4) => {
    let val = 0;
    let amp = 0.5;
    let freq = 1;
    let norm = 0;
    for (let i = 0; i < octaves; i++) {
      val += sample(x * freq, y * freq) * amp;
      norm += amp;
      amp *= 0.5;
      freq *= 2.02;
    }
    return val / norm;
  };
}

// 将灰度高度 Canvas 转换为切线空间 RGB 法线贴图，大幅提升手电斜射时的写实立体感
function heightCanvasToNormalTexture(heightCanvas, strength = 2.4, repeatX = 1, repeatY = 1) {
  const w = heightCanvas.width;
  const h = heightCanvas.height;
  const ctx = heightCanvas.getContext('2d');
  const src = ctx.getImageData(0, 0, w, h).data;

  const outCanvas = document.createElement('canvas');
  outCanvas.width = w;
  outCanvas.height = h;
  const outCtx = outCanvas.getContext('2d');
  const outImg = outCtx.createImageData(w, h);
  const dst = outImg.data;

  const getH = (x, y) => {
    const wx = ((x % w) + w) % w;
    const wy = ((y % h) + h) % h;
    return src[(wy * w + wx) * 4] / 255;
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const tl = getH(x - 1, y - 1);
      const t = getH(x, y - 1);
      const tr = getH(x + 1, y - 1);
      const l = getH(x - 1, y);
      const r = getH(x + 1, y);
      const bl = getH(x - 1, y + 1);
      const b = getH(x, y + 1);
      const br = getH(x + 1, y + 1);

      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      const dz = 1.0;
      const invLen = 1 / Math.sqrt(dx * dx + dy * dy + dz * dz);

      const idx = (y * w + x) * 4;
      dst[idx] = Math.round((-dx * invLen * 0.5 + 0.5) * 255);
      dst[idx + 1] = Math.round((-dy * invLen * 0.5 + 0.5) * 255);
      dst[idx + 2] = Math.round((dz * invLen * 0.5 + 0.5) * 255);
      dst[idx + 3] = 255;
    }
  }
  outCtx.putImageData(outImg, 0, 0);
  return configureTexture(outCanvas, false, repeatX, repeatY);
}

function configureTexture(canvas, isColor = true, repeatX = 1, repeatY = 1) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 8;
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

// 1. 世纪末中式老式医院双色墙（发黄脱皮灰泥上墙 + 墨绿半光油漆墙裙 + 暗红腰线 + 潮湿水痕霉斑）
function createHospitalWallPBR(bloody = false) {
  const w = 512;
  const h = 512;
  const cCol = makeCanvas(w, h);
  const cH = makeCanvas(w, h);
  const cR = makeCanvas(w, h);
  const col = cCol.getContext('2d');
  const hCtx = cH.getContext('2d');
  const rCtx = cR.getContext('2d');

  const n1 = createNoise2D(bloody ? 991 : 101);
  const n2 = createNoise2D(bloody ? 773 : 202);
  const rng = createRng(bloody ? 404 : 1998);

  const dadoY = Math.floor(h * 0.58); // 约 1.4m 高度以下为墨绿墙裙
  const stripeH = 14;

  const colImg = col.createImageData(w, h);
  const hImg = hCtx.createImageData(w, h);
  const rImg = rCtx.createImageData(w, h);

  for (let y = 0; y < h; y++) {
    const vNorm = y / h;
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const gFine = n1(x * 0.08, y * 0.08, 4);
      const gBroad = n2(x * 0.015, y * 0.015, 4);
      const streak = n1(x * 0.09, y * 0.012, 3); // 竖向水渍流痕
      const peel = n2(x * 0.035 + 11, y * 0.035 + 7, 4);

      let r, g, b, heightVal, roughVal;

      if (y < dadoY) {
        // 发黄陈旧白灰墙面
        const dirt = (1 - gBroad) * 34 + (vNorm < 0.14 ? (0.14 - vNorm) * 190 : 0);
        r = 152 - dirt + (gFine - 0.5) * 18;
        g = 148 - dirt * 0.96 + (gFine - 0.5) * 16;
        b = 132 - dirt * 0.88 + (gFine - 0.5) * 14;
        heightVal = 155 + (gFine - 0.5) * 38;
        roughVal = 228 + (gBroad - 0.5) * 26;

        // 顶部渗透霉斑与暗褐水痕
        if (streak > 0.63 && vNorm < 0.52) {
          const sAmt = Math.min(1, (streak - 0.63) * 3.8) * (1 - vNorm * 1.4);
          r -= sAmt * 55;
          g -= sAmt * 46;
          b -= sAmt * 42;
          roughVal -= sAmt * 35;
        }
      } else if (y < dadoY + stripeH) {
        // 暗红/铁锈红复古腰线
        const edge = (y === dadoY || y === dadoY + stripeH - 1) ? -22 : 0;
        r = 88 + (gFine - 0.5) * 16 + edge;
        g = 28 + (gFine - 0.5) * 10 + edge;
        b = 26 + (gFine - 0.5) * 10 + edge;
        heightVal = 182 + (gFine - 0.5) * 18;
        roughVal = 128 + (gBroad - 0.5) * 30;
      } else {
        // 1990s 标志性墨绿/冷青灰油漆墙裙
        const bottomGrime = vNorm > 0.88 ? (vNorm - 0.88) * 310 : 0;
        r = 40 + (gBroad - 0.5) * 14 - bottomGrime * 0.55;
        g = 67 + (gBroad - 0.5) * 18 - bottomGrime * 0.72;
        b = 58 + (gBroad - 0.5) * 15 - bottomGrime * 0.65;
        heightVal = 172 + (gFine - 0.5) * 14;
        // 油漆表面半光，手电扫过有质感反光
        roughVal = 104 + (gBroad - 0.5) * 46 + (bottomGrime > 0 ? 70 : 0);
      }

      // 墙皮剥落露出底层暗灰水泥（带明显凹凸落差）
      const peelThreshold = bloody ? 0.72 : 0.77;
      if (peel > peelThreshold && Math.abs(y - dadoY) > 6) {
        const edgeBoost = peel < peelThreshold + 0.03 ? 28 : -46;
        r = 72 + (gFine - 0.5) * 24;
        g = 70 + (gFine - 0.5) * 22;
        b = 66 + (gFine - 0.5) * 20;
        heightVal = 120 + edgeBoost + (gFine - 0.5) * 40;
        roughVal = 242;
      }

      // 踢脚线（最底部 22px 暗褐/深灰水泥踢脚）
      if (y > h - 22) {
        r = 32 + (gFine - 0.5) * 12;
        g = 34 + (gFine - 0.5) * 12;
        b = 33 + (gFine - 0.5) * 12;
        heightVal = 205;
        roughVal = 185;
      }

      colImg.data[idx] = Math.max(0, Math.min(255, r));
      colImg.data[idx + 1] = Math.max(0, Math.min(255, g));
      colImg.data[idx + 2] = Math.max(0, Math.min(255, b));
      colImg.data[idx + 3] = 255;

      const hv = Math.max(0, Math.min(255, heightVal));
      hImg.data[idx] = hImg.data[idx + 1] = hImg.data[idx + 2] = hv;
      hImg.data[idx + 3] = 255;

      const rv = Math.max(25, Math.min(255, roughVal));
      rImg.data[idx] = rImg.data[idx + 1] = rImg.data[idx + 2] = rv;
      rImg.data[idx + 3] = 255;
    }
  }

  col.putImageData(colImg, 0, 0);
  hCtx.putImageData(hImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  // 叠加细微灰泥裂缝与刮痕
  col.strokeStyle = 'rgba(28,24,20,0.42)';
  hCtx.strokeStyle = 'rgba(30,30,30,0.85)';
  for (let i = 0; i < 9; i++) {
    let cx = rng() * w;
    let cy = rng() * (dadoY - 10);
    col.lineWidth = 0.8 + rng() * 1.1;
    hCtx.lineWidth = col.lineWidth + 0.6;
    col.beginPath();
    hCtx.beginPath();
    col.moveTo(cx, cy);
    hCtx.moveTo(cx, cy);
    const segs = 6 + Math.floor(rng() * 8);
    for (let s = 0; s < segs; s++) {
      cx += (rng() - 0.5) * 26;
      cy += rng() * 24;
      col.lineTo(cx, cy);
      hCtx.lineTo(cx, cy);
    }
    col.stroke();
    hCtx.stroke();
  }

  // 404 封存室专属暗红干涸抓痕与诡异涂鸦字样
  if (bloody) {
    // 暗红滴落痕迹
    for (let i = 0; i < 16; i++) {
      const bx = rng() * w;
      const by = 40 + rng() * 260;
      const len = 30 + rng() * 140;
      const grad = col.createLinearGradient(bx, by, bx, by + len);
      grad.addColorStop(0, 'rgba(78, 9, 9, 0.78)');
      grad.addColorStop(1, 'rgba(52, 6, 6, 0.0)');
      col.fillStyle = grad;
      col.fillRect(bx, by, 2 + rng() * 5, len);
      // 血渍稍带微光泽
      rCtx.fillStyle = 'rgba(95,95,95,0.6)';
      rCtx.fillRect(bx, by, 3, len * 0.7);
    }

    // 五指抓痕
    for (let gIdx = 0; gIdx < 4; gIdx++) {
      const sx = 60 + rng() * (w - 140);
      const sy = 90 + rng() * 220;
      for (let f = 0; f < 4; f++) {
        col.strokeStyle = 'rgba(62, 7, 7, 0.72)';
        col.lineWidth = 2.2;
        hCtx.strokeStyle = 'rgba(20, 20, 20, 0.9)';
        hCtx.lineWidth = 2.6;
        col.beginPath();
        hCtx.beginPath();
        col.moveTo(sx + f * 9, sy + f * 2);
        col.quadraticCurveTo(sx + f * 9 + 14, sy + 55, sx + f * 9 - 8, sy + 115);
        hCtx.moveTo(sx + f * 9, sy + f * 2);
        hCtx.quadraticCurveTo(sx + f * 9 + 14, sy + 55, sx + f * 9 - 8, sy + 115);
        col.stroke();
        hCtx.stroke();
      }
    }

    // 墙面诡异歪斜红字
    col.save();
    col.fillStyle = 'rgba(92, 10, 10, 0.76)';
    col.font = 'bold 42px "KaiTi", "STKaiti", "SimSun", serif';
    col.translate(72, 175);
    col.rotate(-0.08);
    col.fillText('别回头', 0, 0);
    col.font = 'bold 34px "KaiTi", "STKaiti", "SimSun", serif';
    col.fillText('关掉灯', 180, 56);
    col.font = 'bold 28px monospace';
    col.fillText('404  404  404', 20, 104);
    col.restore();
  }

  return {
    map: configureTexture(cCol, true, 1, 1),
    normalMap: heightCanvasToNormalTexture(cH, 2.3, 1, 1),
    roughnessMap: configureTexture(cR, false, 1, 1),
  };
}

// 2. 老式水磨石湿滑地砖（带碎石骨料、铜条分格缝、积水低粗糙镜面反光）
function createTerrazzoFloorPBR() {
  const w = 512;
  const h = 512;
  const cCol = makeCanvas(w, h);
  const cH = makeCanvas(w, h);
  const cR = makeCanvas(w, h);
  const col = cCol.getContext('2d');
  const hCtx = cH.getContext('2d');
  const rCtx = cR.getContext('2d');

  const n1 = createNoise2D(303);
  const nWet = createNoise2D(505);
  const rng = createRng(199804);

  // 基础灰青色水磨石底色
  col.fillStyle = '#535855';
  col.fillRect(0, 0, w, h);
  hCtx.fillStyle = '#a8a8a8';
  hCtx.fillRect(0, 0, w, h);
  rCtx.fillStyle = '#929292';
  rCtx.fillRect(0, 0, w, h);

  // 绘制数千颗碎石骨料颗粒
  const chipColors = ['#2e312f', '#7e817c', '#9da097', '#3f342d', '#626963', '#232524'];
  for (let i = 0; i < 4200; i++) {
    const x = rng() * w;
    const y = rng() * h;
    const sz = 1.2 + rng() * 3.8;
    col.fillStyle = chipColors[Math.floor(rng() * chipColors.length)];
    col.beginPath();
    col.moveTo(x, y);
    col.lineTo(x + sz, y + (rng() - 0.5) * sz);
    col.lineTo(x + sz * 0.4, y + sz);
    col.closePath();
    col.fill();
  }

  // 叠加全局脏污与潮湿水洼粗糙度贴图
  const colImg = col.getImageData(0, 0, w, h);
  const hImg = hCtx.getImageData(0, 0, w, h);
  const rImg = rCtx.getImageData(0, 0, w, h);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const dirt = n1(x * 0.02, y * 0.02, 4);
      const wet = nWet(x * 0.014, y * 0.014, 4);
      const grimeMul = 0.68 + dirt * 0.48;

      let r = colImg.data[idx] * grimeMul;
      let g = colImg.data[idx + 1] * grimeMul;
      let b = colImg.data[idx + 2] * grimeMul;

      let rough = 122 + (1 - dirt) * 78;
      let height = 165 + (dirt - 0.5) * 18;

      // 局部暗色积水区域：颜色更深、粗糙度极低（镜面湿滑反光！）
      if (wet > 0.62) {
        const wAmt = Math.min(1, (wet - 0.62) * 5.0);
        r *= 1 - wAmt * 0.28;
        g *= 1 - wAmt * 0.24;
        b *= 1 - wAmt * 0.20;
        rough = rough * (1 - wAmt) + 18 * wAmt;
        height = height * (1 - wAmt) + 178 * wAmt;
      }

      colImg.data[idx] = Math.max(0, Math.min(255, r));
      colImg.data[idx + 1] = Math.max(0, Math.min(255, g));
      colImg.data[idx + 2] = Math.max(0, Math.min(255, b));

      hImg.data[idx] = hImg.data[idx + 1] = hImg.data[idx + 2] = Math.max(0, Math.min(255, height));
      rImg.data[idx] = rImg.data[idx + 1] = rImg.data[idx + 2] = Math.max(14, Math.min(255, rough));
    }
  }
  col.putImageData(colImg, 0, 0);
  hCtx.putImageData(hImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  // 经典水磨石铜条/暗缝分格（2x2 块/贴图）
  const step = w / 2;
  col.strokeStyle = 'rgba(22, 24, 23, 0.85)';
  col.lineWidth = 4;
  hCtx.strokeStyle = '#202020';
  hCtx.lineWidth = 5;
  rCtx.strokeStyle = '#ececec';
  rCtx.lineWidth = 5;
  for (let i = 0; i <= 2; i++) {
    const p = i * step;
    col.beginPath(); col.moveTo(p, 0); col.lineTo(p, h); col.stroke();
    col.beginPath(); col.moveTo(0, p); col.lineTo(w, p); col.stroke();
    hCtx.beginPath(); hCtx.moveTo(p, 0); hCtx.lineTo(p, h); hCtx.stroke();
    hCtx.beginPath(); hCtx.moveTo(0, p); hCtx.lineTo(w, p); hCtx.stroke();
    rCtx.beginPath(); rCtx.moveTo(p, 0); rCtx.lineTo(p, h); rCtx.stroke();
    rCtx.beginPath(); rCtx.moveTo(0, p); rCtx.lineTo(w, p); rCtx.stroke();
  }

  return {
    map: configureTexture(cCol, true, 1, 1),
    normalMap: heightCanvasToNormalTexture(cH, 2.5, 1, 1),
    roughnessMap: configureTexture(cR, false, 1, 1),
  };
}

// 3. 工业阴暗水泥天花板（渗水霉斑、矿棉/模板接缝）
function createCeilingPBR() {
  const w = 512;
  const h = 512;
  const cCol = makeCanvas(w, h);
  const cH = makeCanvas(w, h);
  const cR = makeCanvas(w, h);
  const col = cCol.getContext('2d');
  const hCtx = cH.getContext('2d');
  const rCtx = cR.getContext('2d');
  const n = createNoise2D(606);
  const n2 = createNoise2D(607);

  const ci = col.createImageData(w, h);
  const hi = hCtx.createImageData(w, h);
  const ri = rCtx.createImageData(w, h);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const f1 = n(x * 0.03, y * 0.03, 4);
      const f2 = n2(x * 0.09, y * 0.09, 3);
      const stain = f1 < 0.38 ? (0.38 - f1) * 145 : 0;
      const base = 74 + (f1 - 0.5) * 28 + (f2 - 0.5) * 18 - stain;
      ci.data[idx] = Math.max(12, base);
      ci.data[idx + 1] = Math.max(14, base + 2);
      ci.data[idx + 2] = Math.max(12, base - 2);
      ci.data[idx + 3] = 255;

      const hv = Math.max(0, Math.min(255, 140 + (f2 - 0.5) * 55));
      hi.data[idx] = hi.data[idx + 1] = hi.data[idx + 2] = hv;
      hi.data[idx + 3] = 255;

      const rv = Math.max(150, Math.min(255, 232 - stain * 0.7));
      ri.data[idx] = ri.data[idx + 1] = ri.data[idx + 2] = rv;
      ri.data[idx + 3] = 255;
    }
  }
  col.putImageData(ci, 0, 0);
  hCtx.putImageData(hi, 0, 0);
  rCtx.putImageData(ri, 0, 0);

  // 水泥浇筑板缝
  col.strokeStyle = 'rgba(18,20,19,0.55)';
  col.lineWidth = 3;
  hCtx.strokeStyle = '#303030';
  hCtx.lineWidth = 4;
  for (let i = 1; i < 4; i++) {
    const p = i * (w / 4);
    col.beginPath(); col.moveTo(p, 0); col.lineTo(p, h); col.stroke();
    hCtx.beginPath(); hCtx.moveTo(p, 0); hCtx.lineTo(p, h); hCtx.stroke();
  }

  return {
    map: configureTexture(cCol, true, 1, 1),
    normalMap: heightCanvasToNormalTexture(cH, 2.0, 1, 1),
    roughnessMap: configureTexture(cR, false, 1, 1),
  };
}

// 4. 斑驳老式红棕木门 / 铁锈金属门 PBR
function createDoorPBR(variant = 'wood') {
  const w = 256;
  const h = 512;
  const cCol = makeCanvas(w, h);
  const cH = makeCanvas(w, h);
  const cR = makeCanvas(w, h);
  const col = cCol.getContext('2d');
  const hCtx = cH.getContext('2d');
  const rCtx = cR.getContext('2d');
  const n = createNoise2D(variant === 'iron404' ? 4041 : variant === 'metal' ? 881 : 712);

  const ci = col.createImageData(w, h);
  const hi = hCtx.createImageData(w, h);
  const ri = rCtx.createImageData(w, h);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const grain = variant === 'wood'
        ? n(x * 0.14, y * 0.018, 4)
        : n(x * 0.04, y * 0.04, 4);
      const grime = n(x * 0.02 + 5, y * 0.02 + 9, 4);

      let r, g, b, hv, rv;
      if (variant === 'wood') {
        r = 72 + grain * 34 - (1 - grime) * 26;
        g = 46 + grain * 22 - (1 - grime) * 20;
        b = 34 + grain * 15 - (1 - grime) * 16;
        hv = 140 + grain * 45;
        rv = 145 + (1 - grime) * 60;
      } else if (variant === 'iron404') {
        // 404 血锈厚重铁门
        const rust = grime > 0.52 ? (grime - 0.52) * 2.1 : 0;
        r = 58 + rust * 54 + grain * 16;
        g = 24 + rust * 18 + grain * 10;
        b = 22 + grain * 10;
        hv = 150 + grain * 55 - rust * 35;
        rv = 120 + rust * 110;
      } else {
        // 老式灰绿/旧不锈钢铁门（电梯与配电间）
        const rust = grime > 0.65 ? (grime - 0.65) * 2.4 : 0;
        r = 64 + grain * 24 + rust * 55;
        g = 74 + grain * 24 + rust * 20;
        b = 70 + grain * 22 - rust * 10;
        hv = 155 + grain * 30;
        rv = 92 + rust * 120;
      }
      ci.data[idx] = Math.max(0, Math.min(255, r));
      ci.data[idx + 1] = Math.max(0, Math.min(255, g));
      ci.data[idx + 2] = Math.max(0, Math.min(255, b));
      ci.data[idx + 3] = 255;
      hi.data[idx] = hi.data[idx + 1] = hi.data[idx + 2] = Math.max(0, Math.min(255, hv));
      hi.data[idx + 3] = 255;
      ri.data[idx] = ri.data[idx + 1] = ri.data[idx + 2] = Math.max(30, Math.min(255, rv));
      ri.data[idx + 3] = 255;
    }
  }
  col.putImageData(ci, 0, 0);
  hCtx.putImageData(hi, 0, 0);
  rCtx.putImageData(ri, 0, 0);

  // 门板浮雕框线与观察窗边框
  col.strokeStyle = 'rgba(18,14,12,0.75)';
  col.lineWidth = 6;
  hCtx.strokeStyle = '#303030';
  hCtx.lineWidth = 8;
  col.strokeRect(22, 34, w - 44, 170);
  hCtx.strokeRect(22, 34, w - 44, 170);
  col.strokeRect(22, 232, w - 44, 245);
  hCtx.strokeRect(22, 232, w - 44, 245);

  if (variant === 'iron404') {
    // 封条与警告斜纹
    col.fillStyle = 'rgba(165, 148, 102, 0.85)';
    col.save();
    col.translate(w / 2, 240);
    col.rotate(-0.22);
    col.fillRect(-110, -18, 220, 36);
    col.fillStyle = '#5e0a0a';
    col.font = 'bold 22px "SimSun", serif';
    col.textAlign = 'center';
    col.fillText('封 存  严 禁 开 启', 0, 8);
    col.restore();
  }

  return {
    map: configureTexture(cCol, true, 1, 1),
    normalMap: heightCanvasToNormalTexture(cH, 2.2, 1, 1),
    roughnessMap: configureTexture(cR, false, 1, 1),
  };
}

// 5. 生锈漆面金属 PBR（铁皮柜、配电箱、办公桌、床架）
function createPaintedMetalPBR(baseHex = '#32443d', seed = 909) {
  const w = 256;
  const h = 256;
  const cCol = makeCanvas(w, h);
  const cH = makeCanvas(w, h);
  const cR = makeCanvas(w, h);
  const col = cCol.getContext('2d');
  const hCtx = cH.getContext('2d');
  const rCtx = cR.getContext('2d');
  const n = createNoise2D(seed);

  const baseColor = new THREE.Color(baseHex);
  const br = baseColor.r * 255;
  const bg = baseColor.g * 255;
  const bb = baseColor.b * 255;

  const ci = col.createImageData(w, h);
  const hi = hCtx.createImageData(w, h);
  const ri = rCtx.createImageData(w, h);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const g1 = n(x * 0.04, y * 0.04, 4);
      const edgeDist = Math.min(x, y, w - 1 - x, h - 1 - y) / 28;
      const edgeWear = Math.max(0, 1 - edgeDist) * g1;
      const rust = g1 > 0.68 || edgeWear > 0.48 ? Math.min(1, (g1 - 0.55) * 2.2 + edgeWear) : 0;

      const r = br * (0.85 + g1 * 0.25) * (1 - rust) + 92 * rust;
      const g = bg * (0.85 + g1 * 0.25) * (1 - rust) + 46 * rust;
      const b = bb * (0.85 + g1 * 0.25) * (1 - rust) + 28 * rust;

      ci.data[idx] = Math.max(0, Math.min(255, r));
      ci.data[idx + 1] = Math.max(0, Math.min(255, g));
      ci.data[idx + 2] = Math.max(0, Math.min(255, b));
      ci.data[idx + 3] = 255;

      const hv = 165 - rust * 55 + (g1 - 0.5) * 24;
      hi.data[idx] = hi.data[idx + 1] = hi.data[idx + 2] = Math.max(0, Math.min(255, hv));
      hi.data[idx + 3] = 255;

      const rv = 90 + rust * 145 + (1 - g1) * 35;
      ri.data[idx] = ri.data[idx + 1] = ri.data[idx + 2] = Math.max(35, Math.min(255, rv));
      ri.data[idx + 3] = 255;
    }
  }
  col.putImageData(ci, 0, 0);
  hCtx.putImageData(hi, 0, 0);
  rCtx.putImageData(ri, 0, 0);

  return {
    map: configureTexture(cCol, true, 1, 1),
    normalMap: heightCanvasToNormalTexture(cH, 1.8, 1, 1),
    roughnessMap: configureTexture(cR, false, 1, 1),
  };
}

// 6. 中式复古门牌与警示牌贴图（清晰锐利，夜晚手电照过去极度真实）
export function createSignTexture(title, subtitle = '', bg = '#172d24', fg = '#d8dfd3', border = '#8c9c8e') {
  const c = makeCanvas(512, 192);
  const ctx = c.getContext('2d');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 512, 192);

  // 做旧斑点
  const rng = createRng(title.length * 137 + subtitle.length * 31);
  for (let i = 0; i < 650; i++) {
    ctx.fillStyle = `rgba(0,0,0,${rng() * 0.25})`;
    ctx.fillRect(rng() * 512, rng() * 192, 2 + rng() * 8, 2 + rng() * 4);
  }

  ctx.strokeStyle = border;
  ctx.lineWidth = 8;
  ctx.strokeRect(12, 12, 488, 168);

  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = subtitle ? 'bold 64px "Microsoft YaHei", "SimHei", sans-serif' : 'bold 78px "Microsoft YaHei", "SimHei", sans-serif';
  ctx.fillText(title, 256, subtitle ? 76 : 98);

  if (subtitle) {
    ctx.font = 'bold 28px monospace';
    ctx.fillStyle = 'rgba(218, 226, 214, 0.85)';
    ctx.fillText(subtitle, 256, 142);
  }

  // 四角螺丝孔
  ctx.fillStyle = '#181818';
  [[28, 28], [484, 28], [28, 164], [484, 164]].forEach(([sx, sy]) => {
    ctx.beginPath();
    ctx.arc(sx, sy, 6, 0, Math.PI * 2);
    ctx.fill();
  });

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

// 7. 402 药房 X 光观片灯箱贴图（包含写实颅骨/肋骨影像 + 红笔手写密码后两位！）
export function createXRayLightboxTexture(codeLastTwo) {
  const c = makeCanvas(512, 256);
  const ctx = c.getContext('2d');

  // 灯箱冷白偏青背光
  const bg = ctx.createLinearGradient(0, 0, 512, 256);
  bg.addColorStop(0, '#c9eceb');
  bg.addColorStop(0.5, '#dff6f4');
  bg.addColorStop(1, '#b6dedc');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 512, 256);

  // 两张暗蓝黑底胶片
  const drawFilm = (fx, fy, fw, fh, type) => {
    ctx.fillStyle = '#0c1820';
    ctx.fillRect(fx, fy, fw, fh);
    ctx.strokeStyle = '#334d59';
    ctx.lineWidth = 3;
    ctx.strokeRect(fx, fy, fw, fh);

    ctx.save();
    ctx.translate(fx + fw / 2, fy + fh / 2);
    if (type === 'skull') {
      // 颅骨剪影
      const g = ctx.createRadialGradient(0, -14, 10, 0, -10, 62);
      g.addColorStop(0, 'rgba(220,248,255,0.85)');
      g.addColorStop(0.65, 'rgba(130,195,215,0.45)');
      g.addColorStop(1, 'rgba(12,24,32,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(0, -18, 46, 56, 0, 0, Math.PI * 2);
      ctx.fill();
      // 下颌
      ctx.fillStyle = 'rgba(185,232,245,0.55)';
      ctx.beginPath();
      ctx.roundRect(-26, 16, 52, 34, 12);
      ctx.fill();
      // 空洞眼眶与鼻腔（恐怖细节）
      ctx.fillStyle = '#071016';
      ctx.beginPath();
      ctx.ellipse(-16, -12, 12, 10, 0.1, 0, Math.PI * 2);
      ctx.ellipse(16, -12, 12, 10, -0.1, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(0, -2);
      ctx.lineTo(-6, 14);
      ctx.lineTo(6, 14);
      ctx.closePath();
      ctx.fill();
      // 脊柱颈椎
      ctx.fillStyle = 'rgba(175,220,235,0.48)';
      for (let i = 0; i < 4; i++) ctx.fillRect(-10, 52 + i * 11, 20, 7);
    } else {
      // 胸腔肋骨剪影
      ctx.fillStyle = 'rgba(200,240,250,0.65)';
      ctx.fillRect(-8, -76, 16, 152);
      ctx.strokeStyle = 'rgba(180,235,248,0.68)';
      ctx.lineWidth = 6;
      for (let i = -3; i <= 3; i++) {
        const y = i * 20;
        const rx = 54 - Math.abs(i) * 5;
        ctx.beginPath();
        ctx.arc(0, y, rx, Math.PI * 1.15, Math.PI * 1.85);
        ctx.stroke();
      }
      // 暗影异物
      ctx.fillStyle = 'rgba(18, 8, 12, 0.72)';
      ctx.beginPath();
      ctx.arc(14, -4, 18, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  };

  drawFilm(22, 18, 212, 220, 'skull');
  drawFilm(276, 18, 212, 220, 'chest');

  // 红笔记号笔在第二张片子上圈出电梯密码后两位！
  ctx.save();
  ctx.strokeStyle = '#c81c1c';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.ellipse(382, 134, 62, 42, -0.12, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = '#ff2a2a';
  ctx.font = 'bold 54px monospace';
  ctx.textAlign = 'center';
  ctx.fillText(codeLastTwo, 382, 152);
  ctx.font = 'bold 18px "Microsoft YaHei", sans-serif';
  ctx.fillStyle = '#f8c4c4';
  ctx.fillText('电梯后两位', 382, 198);
  ctx.fillText('NO.04 病例', 128, 226);
  ctx.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// 8. 公告栏贴图（泛黄纸条、平面示意图、警告语）
export function createBulletinBoardTexture() {
  const c = makeCanvas(512, 320);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#2d241b';
  ctx.fillRect(0, 0, 512, 320);
  ctx.fillStyle = '#473626';
  ctx.fillRect(14, 14, 484, 292);

  // 几张泛黄纸条
  const papers = [
    { x: 32, y: 34, w: 148, h: 192, rot: -0.04, title: '夜班须知', lines: ['1. 零点后锁门', '2. 听见拖地声', '   立刻关手电', '3. 勿开404室', '4. 躲入铁柜'] },
    { x: 204, y: 28, w: 132, h: 122, rot: 0.05, title: '停电通知', lines: ['403配电间', '需补齐保险丝', '方可恢复门禁'] },
    { x: 356, y: 42, w: 126, h: 168, rot: -0.06, title: '异常报告', lines: ['404病患', '对强光敏感', '爆闪可震慑', '切勿对视!'] },
  ];

  papers.forEach(p => {
    ctx.save();
    ctx.translate(p.x + p.w / 2, p.y + p.h / 2);
    ctx.rotate(p.rot);
    ctx.fillStyle = '#cfc3a1';
    ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
    // 红图钉
    ctx.fillStyle = '#991b1b';
    ctx.beginPath();
    ctx.arc(0, -p.h / 2 + 10, 5, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#241d16';
    ctx.font = 'bold 18px "Microsoft YaHei", sans-serif';
    ctx.fillText(p.title, -p.w / 2 + 12, -p.h / 2 + 34);
    ctx.font = '13px "Microsoft YaHei", sans-serif';
    p.lines.forEach((ln, idx) => {
      ctx.fillText(ln, -p.w / 2 + 12, -p.h / 2 + 60 + idx * 22);
    });
    ctx.restore();
  });

  // 底部手写红字便利贴
  ctx.save();
  ctx.translate(275, 224);
  ctx.rotate(0.03);
  ctx.fillStyle = '#cbb97b';
  ctx.fillRect(-70, -45, 140, 90);
  ctx.fillStyle = '#8b1010';
  ctx.font = 'bold 20px "KaiTi", serif';
  ctx.fillText('它就在走廊里', -60, -4);
  ctx.fillText('别开灯跑！', -52, 26);
  ctx.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// 9. 动态 CRT 监控屏纹理（值班室监控电脑可实时跳动噪点与时间！）
export function createCRTMonitorTexture() {
  const c = makeCanvas(256, 192);
  const ctx = c.getContext('2d');
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;

  const update = (time, alertMode = false, entityNear = false) => {
    ctx.fillStyle = alertMode ? '#1b0707' : '#061412';
    ctx.fillRect(0, 0, 256, 192);

    // 模拟走廊暗绿监控画面透视线条
    ctx.strokeStyle = alertMode ? 'rgba(220,50,50,0.35)' : 'rgba(90,220,170,0.28)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, 0); ctx.lineTo(88, 66);
    ctx.moveTo(256, 0); ctx.lineTo(168, 66);
    ctx.moveTo(0, 192); ctx.lineTo(88, 134);
    ctx.moveTo(256, 192); ctx.lineTo(168, 134);
    ctx.strokeRect(88, 66, 80, 68);
    ctx.stroke();

    // 偶发诡异黑影站立在 404 镜头尽头
    if (entityNear || Math.sin(time * 0.7) > 0.72) {
      ctx.fillStyle = alertMode ? 'rgba(255,90,90,0.55)' : 'rgba(180,255,220,0.38)';
      ctx.beginPath();
      ctx.ellipse(128, 92, 7, 10, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillRect(118, 102, 20, 32);
    }

    // 扫描线与随机雪花
    ctx.fillStyle = 'rgba(0,0,0,0.32)';
    for (let y = 0; y < 192; y += 4) ctx.fillRect(0, y, 256, 2);

    for (let i = 0; i < 60; i++) {
      const nx = Math.random() * 256;
      const ny = Math.random() * 192;
      ctx.fillStyle = `rgba(180,255,230,${Math.random() * 0.25})`;
      ctx.fillRect(nx, ny, 3 + Math.random() * 14, 2);
    }

    ctx.fillStyle = alertMode ? '#ff5555' : '#6bffb8';
    ctx.font = 'bold 13px monospace';
    ctx.fillText(alertMode ? 'CAM-04 [ALERT]' : 'CAM-04 CORRIDOR', 12, 22);
    const sec = Math.floor(time) % 60;
    const min = (42 + Math.floor(time / 60)) % 60;
    ctx.fillText(`1998-11-04 00:${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`, 12, 178);
    if (Math.floor(time * 2) % 2 === 0) {
      ctx.fillStyle = '#ff3030';
      ctx.beginPath();
      ctx.arc(236, 18, 5, 0, Math.PI * 2);
      ctx.fill();
    }
    tex.needsUpdate = true;
  };

  update(0, false, false);
  return { texture: tex, update };
}

// 10. 恐怖实体惨白裂纹瓷面贴图（空洞漆黑眼眶、暗红血泪裂纹、无口缝合线）
export function createEntityFaceTexture() {
  const c = makeCanvas(256, 256);
  const ctx = c.getContext('2d');
  const grad = ctx.createRadialGradient(128, 118, 15, 128, 128, 128);
  grad.addColorStop(0, '#dbd8ce');
  grad.addColorStop(0.65, '#aba79b');
  grad.addColorStop(1, '#5d5a52');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);

  // 瓷面细裂纹
  ctx.strokeStyle = 'rgba(32, 26, 24, 0.72)';
  ctx.lineWidth = 2;
  const cracks = [
    [[128, 22], [116, 62], [122, 95], [96, 124]],
    [[188, 45], [168, 86], [176, 128], [160, 172]],
    [[78, 134], [88, 178], [72, 214]],
  ];
  cracks.forEach(pts => {
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
    ctx.stroke();
  });

  // 深陷漆黑眼窝
  ctx.fillStyle = '#070506';
  ctx.beginPath();
  ctx.ellipse(90, 108, 22, 16, 0.14, 0, Math.PI * 2);
  ctx.ellipse(166, 108, 22, 16, -0.14, 0, Math.PI * 2);
  ctx.fill();

  // 眼窝深处微弱针尖红白反光
  ctx.fillStyle = 'rgba(215, 225, 220, 0.85)';
  ctx.beginPath();
  ctx.arc(92, 108, 2.8, 0, Math.PI * 2);
  ctx.arc(164, 108, 2.8, 0, Math.PI * 2);
  ctx.fill();

  // 眼角渗血泪痕
  ctx.fillStyle = 'rgba(72, 8, 8, 0.65)';
  ctx.fillRect(88, 122, 4, 42);
  ctx.fillRect(164, 122, 5, 56);

  // 歪斜暗色裂嘴与细微缝线
  ctx.strokeStyle = '#180c0c';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(86, 178);
  ctx.quadraticCurveTo(128, 198, 172, 174);
  ctx.stroke();

  ctx.lineWidth = 2;
  for (let x = 96; x <= 162; x += 11) {
    ctx.beginPath();
    ctx.moveTo(x, 172);
    ctx.lineTo(x + 2, 196);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// 10b. 恐怖实体破旧病号袍贴图（泛黄灰布褶皱 + 暗红干涸血迹斑驳 + 底部泥垢）
export function createEntityRobeTexture() {
  const w = 256;
  const h = 256;
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  const n = createNoise2D(4049);
  const rng = createRng(4048);

  const img = ctx.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    const v = y / h;
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const fold = Math.sin((x / w) * Math.PI * 16) * 0.5 + 0.5;
      const dirt = n(x * 0.04, y * 0.03, 4);
      const bottomMud = v > 0.68 ? (v - 0.68) * 2.4 : 0;

      let r = 112 - fold * 22 - (1 - dirt) * 38 - bottomMud * 45;
      let g = 108 - fold * 20 - (1 - dirt) * 36 - bottomMud * 48;
      let b = 98 - fold * 18 - (1 - dirt) * 32 - bottomMud * 46;

      // 胸腹与下摆自然扩散的暗红干涸血污（绝非生硬几何色块！）
      const bloodNoise = n(x * 0.055 + 9, y * 0.045 + 3, 4);
      const chestZone = Math.exp(-Math.pow((v - 0.28) / 0.22, 2)) * 0.85;
      const hemZone = v > 0.72 ? (v - 0.72) * 3.0 : 0;
      const bloodAmt = Math.max(0, (bloodNoise - 0.44) * 2.6) * (chestZone + hemZone);
      if (bloodAmt > 0.05) {
        const k = Math.min(0.92, bloodAmt);
        r = r * (1 - k) + 64 * k;
        g = g * (1 - k) + 12 * k;
        b = b * (1 - k) + 12 * k;
      }

      img.data[idx] = Math.max(10, Math.min(220, r));
      img.data[idx + 1] = Math.max(8, Math.min(220, g));
      img.data[idx + 2] = Math.max(8, Math.min(220, b));
      img.data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  // 垂直暗色血丝与褶皱暗影
  for (let i = 0; i < 24; i++) {
    const sx = rng() * w;
    const sy = rng() * h * 0.7;
    const len = 30 + rng() * 90;
    ctx.fillStyle = 'rgba(42, 7, 7, 0.36)';
    ctx.fillRect(sx, sy, 1 + rng() * 3, len);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

// 11. 褪色民俗黄符纸贴图
export function createTalismanTexture() {
  const c = makeCanvas(128, 256);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#b99642';
  ctx.fillRect(0, 0, 128, 256);
  ctx.strokeStyle = '#7e1212';
  ctx.lineWidth = 5;
  ctx.strokeRect(10, 10, 108, 236);
  ctx.beginPath();
  ctx.moveTo(64, 28);
  ctx.bezierCurveTo(22, 62, 104, 88, 64, 122);
  ctx.bezierCurveTo(26, 152, 98, 176, 64, 212);
  ctx.moveTo(32, 68); ctx.lineTo(96, 68);
  ctx.moveTo(36, 138); ctx.lineTo(92, 138);
  ctx.stroke();
  ctx.fillStyle = '#7e1212';
  ctx.font = 'bold 34px "KaiTi", serif';
  ctx.textAlign = 'center';
  ctx.fillText('敕令', 64, 58);
  ctx.fillText('镇', 64, 228);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// 12. 柔和圆形光晕/烟雾粒子贴图
export function createSoftParticleTexture() {
  const c = makeCanvas(64, 64);
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.45)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

// 汇总生成全场景共享 PBR 材质库（含按墙体长度克隆 repeat 的便捷方法）
export function buildMaterialLibrary() {
  const wallPBR = createHospitalWallPBR(false);
  const wall404PBR = createHospitalWallPBR(true);
  const floorPBR = createTerrazzoFloorPBR();
  const ceilPBR = createCeilingPBR();
  const woodDoorPBR = createDoorPBR('wood');
  const metalDoorPBR = createDoorPBR('metal');
  const iron404PBR = createDoorPBR('iron404');
  const greenMetalPBR = createPaintedMetalPBR('#2f453b', 911);
  const greyMetalPBR = createPaintedMetalPBR('#4c5250', 912);
  const rustMetalPBR = createPaintedMetalPBR('#4d352a', 913);

  const makeTiledMat = (pbr, rx, ry, extra = {}) => {
    const map = pbr.map.clone();
    map.needsUpdate = true;
    map.repeat.set(rx, ry);
    const normalMap = pbr.normalMap.clone();
    normalMap.needsUpdate = true;
    normalMap.repeat.set(rx, ry);
    const roughnessMap = pbr.roughnessMap.clone();
    roughnessMap.needsUpdate = true;
    roughnessMap.repeat.set(rx, ry);
    return new THREE.MeshStandardMaterial({
      map,
      normalMap,
      normalScale: new THREE.Vector2(1.15, 1.15),
      roughnessMap,
      roughness: 1.0,
      metalness: 0.06,
      ...extra,
    });
  };

  return {
    pbr: { wallPBR, wall404PBR, floorPBR, ceilPBR },
    makeWallMat: (widthMeters, bloody = false) =>
      makeTiledMat(bloody ? wall404PBR : wallPBR, Math.max(0.5, widthMeters / 3.4), 1, { metalness: 0.08 }),
    makeFloorMat: (wMeters, dMeters) =>
      makeTiledMat(floorPBR, wMeters / 2.6, dMeters / 2.6, { metalness: 0.14 }),
    makeCeilMat: (wMeters, dMeters) =>
      makeTiledMat(ceilPBR, wMeters / 3.2, dMeters / 3.2, { metalness: 0.04 }),

    woodDoor: new THREE.MeshStandardMaterial({
      ...woodDoorPBR,
      normalScale: new THREE.Vector2(1.0, 1.0),
      roughness: 0.85,
      metalness: 0.08,
    }),
    metalDoor: new THREE.MeshStandardMaterial({
      ...metalDoorPBR,
      normalScale: new THREE.Vector2(1.1, 1.1),
      roughness: 0.72,
      metalness: 0.65,
    }),
    iron404Door: new THREE.MeshStandardMaterial({
      ...iron404PBR,
      normalScale: new THREE.Vector2(1.3, 1.3),
      roughness: 0.8,
      metalness: 0.52,
    }),
    greenMetal: new THREE.MeshStandardMaterial({
      ...greenMetalPBR,
      roughness: 0.75,
      metalness: 0.55,
    }),
    greyMetal: new THREE.MeshStandardMaterial({
      ...greyMetalPBR,
      roughness: 0.68,
      metalness: 0.68,
    }),
    rustMetal: new THREE.MeshStandardMaterial({
      ...rustMetalPBR,
      roughness: 0.88,
      metalness: 0.48,
    }),
    darkWood: new THREE.MeshStandardMaterial({
      color: 0x3b271c,
      roughness: 0.82,
      metalness: 0.05,
    }),
    redCloth: new THREE.MeshStandardMaterial({
      color: 0x621313,
      roughness: 0.94,
      metalness: 0.02,
    }),
    dirtyWhiteCloth: new THREE.MeshStandardMaterial({
      color: 0xa7a090,
      roughness: 0.95,
      metalness: 0.01,
    }),
    brass: new THREE.MeshStandardMaterial({
      color: 0xb89647,
      roughness: 0.36,
      metalness: 0.86,
    }),
    glass: new THREE.MeshPhysicalMaterial({
      color: 0x89a8a0,
      roughness: 0.25,
      metalness: 0.05,
      transparent: true,
      opacity: 0.32,
    }),
    softParticleTex: createSoftParticleTexture(),
    talismanTex: createTalismanTexture(),
  };
}
