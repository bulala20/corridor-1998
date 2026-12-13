import * as THREE from 'three';
import {
  createSignTexture,
  createXRayLightboxTexture,
  createBulletinBoardTexture,
  createCRTMonitorTexture,
} from './textures.js';

const WALL_H = 3.4;
const WALL_T = 0.24;
const DOOR_H = 2.42;

// 构建整层地下疗养院建筑、写实道具、动态灯具、交互物体、碰撞箱与 AI 导航路点图
export function buildLevel(scene, mats, elevatorCode) {
  const colliders = [];     // { minX, maxX, minZ, maxZ, id?, enabled? }
  const interactables = []; // { id, type, label, mesh, pos, radius, data }
  const doors = new Map();
  const lockers = [];
  const flickers = [];      // 荧光灯管动态虚拟灯列表
  const virtualLights = []; // 所有房间/道具/应急虚拟光源，统一由 6 槽位动态光源池驱动
  const animatedProps = []; // 挂钟秒针、香烟粒子、404摇晃红灯、CRT屏幕、输液瓶等

  // 全局创建 8 个真实 PointLight 槽位（按距离动态绑定到离玩家最近的 8 盏物理强度灯）
  const LIGHT_POOL_SIZE = 8;
  const lightPool = [];
  for (let i = 0; i < LIGHT_POOL_SIZE; i++) {
    const pl = new THREE.PointLight(0xffffff, 0, 14, 1.55);
    scene.add(pl);
    lightPool.push(pl);
  }

  const registerVirtualLight = (pos, colorHex, intensity, distance = 8.0, decay = 1.75) => {
    const vl = {
      pos: pos.clone(),
      color: new THREE.Color(colorHex),
      intensity,
      distance,
      decay,
      priority: 0,
    };
    virtualLights.push(vl);
    return vl;
  };

  // 柔和发光光晕 Sprite（用于道具引导、门禁微光与灯管柔晕，零着色器光照开销！）
  const addGlowSprite = (parent, colorHex, scale = 0.55, opacity = 0.45, x = 0, y = 0, z = 0) => {
    const spMat = new THREE.SpriteMaterial({
      map: mats.softParticleTex,
      color: colorHex,
      transparent: true,
      opacity,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const sp = new THREE.Sprite(spMat);
    sp.scale.set(scale, scale, 1);
    sp.position.set(x, y, z);
    parent.add(sp);
    return sp;
  };

  const addCollider = (minX, maxX, minZ, maxZ, extra = {}) => {
    const c = {
      minX: Math.min(minX, maxX),
      maxX: Math.max(minX, maxX),
      minZ: Math.min(minZ, maxZ),
      maxZ: Math.max(minZ, maxZ),
      enabled: true,
      ...extra,
    };
    colliders.push(c);
    return c;
  };

  // 基础直墙（沿 X 或沿 Z）
  const addWallSegment = (x1, z1, x2, z2, opts = {}) => {
    const dx = x2 - x1;
    const dz = z2 - z1;
    const len = Math.hypot(dx, dz);
    if (len < 0.04) return null;
    const h = opts.height ?? WALL_H;
    const yBottom = opts.yBottom ?? 0;
    const t = opts.thickness ?? WALL_T;
    const isX = Math.abs(dx) >= Math.abs(dz);

    const geom = isX ? new THREE.BoxGeometry(len, h, t) : new THREE.BoxGeometry(t, h, len);
    const mat = mats.makeWallMat(len, !!opts.bloody);
    const mesh = new THREE.Mesh(geom, mat);
    mesh.position.set((x1 + x2) / 2, yBottom + h / 2, (z1 + z2) / 2);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);

    if (opts.collide !== false && yBottom < 1.8) {
      const hx = isX ? len / 2 : t / 2;
      const hz = isX ? t / 2 : len / 2;
      addCollider(mesh.position.x - hx, mesh.position.x + hx, mesh.position.z - hz, mesh.position.z + hz);
    }
    return mesh;
  };

  // 带观察窗与防盗铁栏杆的写实隔墙
  const addWallWithWindow = (x1, z1, x2, z2, winStart, winEnd) => {
    const isX = Math.abs(x2 - x1) >= Math.abs(z2 - z1);
    const sMin = isX ? Math.min(x1, x2) : Math.min(z1, z2);
    const sMax = isX ? Math.max(x1, x2) : Math.max(z1, z2);
    const fixed = isX ? z1 : x1;

    const seg = (a, b, opts) =>
      isX ? addWallSegment(a, fixed, b, fixed, opts) : addWallSegment(fixed, a, fixed, b, opts);

    if (winStart > sMin + 0.05) seg(sMin, winStart);
    if (winEnd < sMax - 0.05) seg(winEnd, sMax);

    // 窗下矮墙与窗上过梁
    seg(winStart, winEnd, { height: 1.05, yBottom: 0 });
    seg(winStart, winEnd, { height: WALL_H - 2.3, yBottom: 2.3, collide: false });

    // 窗框、磨砂旧玻璃与竖向铁栏杆
    const winLen = winEnd - winStart;
    const mid = (winStart + winEnd) / 2;
    const glassGeom = isX
      ? new THREE.BoxGeometry(winLen, 1.25, 0.03)
      : new THREE.BoxGeometry(0.03, 1.25, winLen);
    const glass = new THREE.Mesh(glassGeom, mats.glass);
    glass.position.set(isX ? mid : fixed, 1.675, isX ? fixed : mid);
    scene.add(glass);

    // 窗台与顶部金属框
    const sillGeom = isX
      ? new THREE.BoxGeometry(winLen + 0.08, 0.07, WALL_T + 0.06)
      : new THREE.BoxGeometry(WALL_T + 0.06, 0.07, winLen + 0.08);
    [1.06, 2.29].forEach(y => {
      const m = new THREE.Mesh(sillGeom, mats.greenMetal);
      m.position.set(isX ? mid : fixed, y, isX ? fixed : mid);
      scene.add(m);
    });

    // 防盗竖铁杆
    const barCount = Math.max(3, Math.floor(winLen / 0.22));
    const barGeo = new THREE.CylinderGeometry(0.014, 0.014, 1.22, 8);
    for (let i = 1; i < barCount; i++) {
      const p = winStart + (winLen * i) / barCount;
      const bar = new THREE.Mesh(barGeo, mats.rustMetal);
      bar.position.set(isX ? p : fixed, 1.675, isX ? fixed : p);
      bar.castShadow = true;
      scene.add(bar);
    }
  };

  // 带可开关门（或开放拱框）的隔墙，自动处理合页旋转、门锁指示灯、门牌与动态碰撞箱
  const addWallWithDoor = (x1, z1, x2, z2, doorCenter, doorWidth, doorCfg = null) => {
    const isX = Math.abs(x2 - x1) >= Math.abs(z2 - z1);
    const sMin = isX ? Math.min(x1, x2) : Math.min(z1, z2);
    const sMax = isX ? Math.max(x1, x2) : Math.max(z1, z2);
    const fixed = isX ? z1 : x1;
    const dMin = doorCenter - doorWidth / 2;
    const dMax = doorCenter + doorWidth / 2;

    const seg = (a, b, opts) =>
      isX ? addWallSegment(a, fixed, b, fixed, opts) : addWallSegment(fixed, a, fixed, b, opts);

    if (dMin > sMin + 0.04) seg(sMin, dMin, { bloody: doorCfg?.bloody });
    if (dMax < sMax - 0.04) seg(dMax, sMax, { bloody: doorCfg?.bloody });
    // 门洞上方过梁
    seg(dMin, dMax, { height: WALL_H - DOOR_H, yBottom: DOOR_H, collide: false, bloody: doorCfg?.bloody });

    // 立体门框
    const frameMat = doorCfg?.metal ? mats.greyMetal : mats.darkWood;
    const jambGeo = isX
      ? new THREE.BoxGeometry(0.08, DOOR_H, WALL_T + 0.05)
      : new THREE.BoxGeometry(WALL_T + 0.05, DOOR_H, 0.08);
    [dMin + 0.02, dMax - 0.02].forEach(p => {
      const j = new THREE.Mesh(jambGeo, frameMat);
      j.position.set(isX ? p : fixed, DOOR_H / 2, isX ? fixed : p);
      scene.add(j);
    });
    const headGeo = isX
      ? new THREE.BoxGeometry(doorWidth + 0.04, 0.08, WALL_T + 0.06)
      : new THREE.BoxGeometry(WALL_T + 0.06, 0.08, doorWidth + 0.04);
    const head = new THREE.Mesh(headGeo, frameMat);
    head.position.set(isX ? doorCenter : fixed, DOOR_H, isX ? fixed : doorCenter);
    scene.add(head);

    if (!doorCfg) return null;

    // 门牌挂在门上方
    if (doorCfg.signTitle) {
      const signTex = createSignTexture(
        doorCfg.signTitle,
        doorCfg.signSub || '',
        doorCfg.signBg || '#193127',
        doorCfg.signFg || '#dce3d5'
      );
      const signMat = new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.45, metalness: 0.25 });
      const signGeo = new THREE.BoxGeometry(0.68, 0.24, 0.03);
      const sign = new THREE.Mesh(signGeo, signMat);
      const sideSign = doorCfg.signSide ?? 1;
      if (isX) {
        sign.position.set(doorCenter, DOOR_H + 0.34, fixed + sideSign * (WALL_T / 2 + 0.03));
        if (sideSign < 0) sign.rotation.y = Math.PI;
      } else {
        sign.position.set(fixed + sideSign * (WALL_T / 2 + 0.03), DOOR_H + 0.34, doorCenter);
        sign.rotation.y = sideSign > 0 ? Math.PI / 2 : -Math.PI / 2;
      }
      scene.add(sign);
    }

    // 门扇合页组
    const pivot = new THREE.Group();
    const leafW = doorWidth - 0.1;
    const leafH = DOOR_H - 0.04;
    if (isX) {
      pivot.position.set(dMin + 0.05, 0, fixed);
    } else {
      pivot.position.set(fixed, 0, dMin + 0.05);
    }

    const leafMat = doorCfg.variant === 'iron404'
      ? mats.iron404Door
      : doorCfg.metal
        ? mats.metalDoor
        : mats.woodDoor;

    const leafGeo = isX
      ? new THREE.BoxGeometry(leafW, leafH, 0.07)
      : new THREE.BoxGeometry(0.07, leafH, leafW);
    const leaf = new THREE.Mesh(leafGeo, leafMat);
    leaf.position.set(isX ? leafW / 2 : 0, leafH / 2, isX ? 0 : leafW / 2);
    leaf.castShadow = true;
    leaf.receiveShadow = true;
    pivot.add(leaf);

    // 立体黄铜/钢铁门把手（双侧）
    const handleGeo = new THREE.BoxGeometry(0.14, 0.035, 0.16);
    const handle = new THREE.Mesh(handleGeo, doorCfg.metal ? mats.greyMetal : mats.brass);
    if (isX) {
      handle.position.set(leafW - 0.14, 1.04, 0);
    } else {
      handle.position.set(0, 1.04, leafW - 0.14);
      handle.rotation.y = Math.PI / 2;
    }
    pivot.add(handle);

    // 电子门禁状态指示灯（用于 401 档案室等需电力解锁的门）
    let ledMat = null;
    if (doorCfg.hasLed) {
      ledMat = new THREE.MeshStandardMaterial({
        color: 0xff2222,
        emissive: 0xff1111,
        emissiveIntensity: 2.2,
      });
      const led = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.14, 0.06), ledMat);
      const side = doorCfg.signSide ?? 1;
      if (isX) {
        led.position.set(dMax + 0.15, 1.48, fixed + side * (WALL_T / 2 + 0.03));
      } else {
        led.position.set(fixed + side * (WALL_T / 2 + 0.03), 1.48, dMax + 0.15);
      }
      scene.add(led);
    }

    scene.add(pivot);

    // 动态门碰撞箱（开门后失效，关门时阻挡）
    const hx = isX ? doorWidth / 2 : 0.14;
    const hz = isX ? 0.14 : doorWidth / 2;
    const col = addCollider(
      (isX ? doorCenter : fixed) - hx,
      (isX ? doorCenter : fixed) + hx,
      (isX ? fixed : doorCenter) - hz,
      (isX ? fixed : doorCenter) + hz,
      { id: doorCfg.id }
    );

    const doorObj = {
      id: doorCfg.id,
      name: doorCfg.name || '门',
      pivot,
      collider: col,
      ledMat,
      isOpen: !!doorCfg.startOpen,
      angle: doorCfg.startOpen ? (doorCfg.openAngle ?? Math.PI * 0.52) : 0,
      targetAngle: doorCfg.startOpen ? (doorCfg.openAngle ?? Math.PI * 0.52) : 0,
      openAngle: doorCfg.openAngle ?? Math.PI * 0.52,
      locked: !!doorCfg.locked,
      lockType: doorCfg.lockType || null, // 'power' | 'key402' | 'key404' | 'insideLatch'
      insideSide: doorCfg.insideSide || null, // { axis:'z', cmp:'>', val:-5.2 }
      pos: new THREE.Vector3(isX ? doorCenter : fixed, 1.25, isX ? fixed : doorCenter),
    };
    pivot.rotation.y = doorObj.angle;
    if (doorObj.isOpen) col.enabled = false;

    doors.set(doorCfg.id, doorObj);
    interactables.push({
      id: doorCfg.id,
      type: 'door',
      label: doorObj.name,
      mesh: leaf,
      pos: doorObj.pos,
      radius: 2.35,
      data: doorObj,
    });
    return doorObj;
  };

  // =========================================================================
  // 1. 地板与天花板（整体无缝铺设 + 404 封存室 + 电梯轿厢）
  // =========================================================================
  const addFloorCeil = (cx, cz, w, d) => {
    const f = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mats.makeFloorMat(w, d));
    f.rotation.x = -Math.PI / 2;
    f.position.set(cx, 0, cz);
    f.receiveShadow = true;
    scene.add(f);

    const c = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mats.makeCeilMat(w, d));
    c.rotation.x = Math.PI / 2;
    c.position.set(cx, WALL_H, cz);
    scene.add(c);
  };
  addFloorCeil(0, 2, 20.2, 20.2);      // 主建筑底板与顶棚 X[-10..10], Z[-8..12]
  addFloorCeil(0, -11.1, 7.4, 6.4);    // 404 封存室
  addFloorCeil(0, 13.4, 3.2, 3.0);     // 电梯轿厢

  // 天花板外露铸铁消防水管与旧电缆桥架（增强工业/老医院纵深写实感！）
  const pipeGeoZ = new THREE.CylinderGeometry(0.048, 0.048, 19.6, 10);
  [-1.55, 1.55, -8.8, 8.8].forEach(px => {
    const pipe = new THREE.Mesh(pipeGeoZ, mats.rustMetal);
    pipe.rotation.x = Math.PI / 2;
    pipe.position.set(px, WALL_H - 0.16, 1.8);
    scene.add(pipe);
  });
  const pipeGeoX = new THREE.CylinderGeometry(0.042, 0.042, 19.6, 10);
  [-6.6, 0.95].forEach(pz => {
    const pipe = new THREE.Mesh(pipeGeoX, mats.rustMetal);
    pipe.rotation.z = Math.PI / 2;
    pipe.position.set(0, WALL_H - 0.24, pz);
    scene.add(pipe);
  });

  // =========================================================================
  // 2. 精确建筑外墙与房间内墙
  // =========================================================================
  // 南外墙（含电梯开口 X[-1.35..1.35]）
  addWallSegment(-10, 12, -1.35, 12);
  addWallSegment(1.35, 12, 4.0, 12);
  addWallSegment(-1.35, 12, 1.35, 12, { height: WALL_H - DOOR_H, yBottom: DOOR_H, collide: false });

  // 电梯轿厢三面不锈钢内墙
  addWallSegment(-1.5, 12, -1.5, 14.7, { thickness: 0.18 });
  addWallSegment(1.5, 12, 1.5, 14.7, { thickness: 0.18 });
  addWallSegment(-1.5, 14.7, 1.5, 14.7, { thickness: 0.18 });

  // 东南折墙与东外墙
  addWallSegment(4.0, 9.6, 4.0, 12.0);
  addWallSegment(4.0, 9.6, 10.0, 9.6);
  addWallSegment(10.0, -8.0, 10.0, 9.6);

  // 西外墙
  addWallSegment(-10.0, -8.0, -10.0, 12.0);

  // 北外墙（含 404 封存室血锈重型铁门）
  addWallSegment(-10.0, -8.0, -3.6, -8.0);
  addWallSegment(3.6, -8.0, 10.0, -8.0);
  addWallWithDoor(-3.6, -8.0, 3.6, -8.0, 0, 1.46, {
    id: 'door_404',
    name: '404 封存室铁门',
    metal: true,
    variant: 'iron404',
    locked: true,
    lockType: 'key404',
    signTitle: '404 封存室',
    signSub: 'SEALED ARCHIVE · 禁止入内',
    signBg: '#460c0c',
    signFg: '#f4cece',
    signSide: 1,
    openAngle: -Math.PI * 0.56,
  });

  // 404 封存室三面血迹抓痕墙
  addWallSegment(-3.6, -14.2, -3.6, -8.0, { bloody: true });
  addWallSegment(3.6, -14.2, 3.6, -8.0, { bloody: true });
  addWallSegment(-3.6, -14.2, 3.6, -14.2, { bloody: true });

  // 值班室东墙（门 + 铁栏观察窗）与北墙（含直通西侧副廊的安全后门！）
  // 东墙 X=-4, Z:6..12 -> Z:6.45..7.85 观察窗，Z:8.3..9.65 值班室木门
  addWallWithWindow(-4.0, 6.0, -4.0, 8.2, 6.45, 7.8);
  addWallWithDoor(-4.0, 8.2, -4.0, 12.0, 9.0, 1.32, {
    id: 'door_duty',
    name: '值班室木门',
    signTitle: '夜班值班室',
    signSub: 'DUTY OFFICE',
    signSide: 1,
    startOpen: false,
    openAngle: Math.PI * 0.56,
  });
  // 值班室北墙 & 大厅西北转角 Z=6.0
  addWallWithDoor(-10.0, 6.0, -7.4, 6.0, -8.7, 1.3, {
    id: 'door_duty_back',
    name: '西廊防盗安全门',
    metal: true,
    locked: false,
    signTitle: '西侧通道',
    signSub: 'WEST WING',
    signSide: 1,
    openAngle: -Math.PI * 0.56,
  });
  addWallSegment(-7.4, 6.0, -2.0, 6.0); // 隔开值班室/大厅与 401 档案室

  // 401 档案室 X[-7.4..-2.0], Z[1.6..6.0]
  addWallSegment(-7.4, 1.6, -7.4, 6.0);
  addWallSegment(-2.0, 1.6, -2.0, 6.0);
  addWallWithDoor(-7.4, 1.6, -2.0, 1.6, -4.7, 1.34, {
    id: 'door_401',
    name: '401 档案室电子门',
    metal: true,
    locked: true,
    lockType: 'power',
    hasLed: true,
    signTitle: '401 档案室',
    signSub: 'MEDICAL ARCHIVES',
    signSide: -1,
    openAngle: Math.PI * 0.54,
  });

  // 402 废弃药房 X[-7.4..-2.0], Z[-5.2..-1.6]
  addWallSegment(-7.4, -5.2, -7.4, -1.6);
  addWallSegment(-2.0, -5.2, -2.0, -1.6);
  addWallWithDoor(-7.4, -1.6, -2.0, -1.6, -4.7, 1.34, {
    id: 'door_402',
    name: '402 废弃药房',
    locked: true,
    lockType: 'key402',
    signTitle: '402 药房',
    signSub: 'PHARMACY · X-RAY',
    signSide: 1,
    openAngle: -Math.PI * 0.55,
  });
  addWallWithDoor(-7.4, -5.2, -2.0, -5.2, -4.7, 1.34, {
    id: 'door_402_back',
    name: '药房北侧安全门',
    locked: true,
    lockType: 'insideLatch',
    insideSide: { axis: 'z', cmp: '>', val: -5.2 },
    signTitle: '紧急通道',
    signSub: '内侧插销',
    signSide: -1,
    openAngle: Math.PI * 0.54,
  });

  // 403 配电间 X[2.0..7.4], Z[1.6..7.2]（西墙开防盗铁丝观察窗直望主纵廊！）
  addWallWithWindow(2.0, 1.6, 2.0, 7.2, 3.1, 4.9);
  addWallSegment(7.4, 1.6, 7.4, 7.2);
  addWallSegment(2.0, 7.2, 7.4, 7.2);
  addWallWithDoor(2.0, 1.6, 7.4, 1.6, 4.7, 1.34, {
    id: 'door_403',
    name: '403 配电室铁门',
    metal: true,
    locked: false,
    signTitle: '403 配电室',
    signSub: 'HIGH VOLTAGE',
    signBg: '#3a2d0d',
    signFg: '#f5dc82',
    signSide: -1,
    openAngle: Math.PI * 0.54,
  });

  // 405 废弃旧病房 X[2.0..7.4], Z[-5.2..-1.6]（南北双通可穿行绕鬼）
  addWallSegment(2.0, -5.2, 2.0, -1.6);
  addWallSegment(7.4, -5.2, 7.4, -1.6);
  addWallWithDoor(2.0, -1.6, 7.4, -1.6, 4.7, 1.34, {
    id: 'door_405_s',
    name: '405 废弃病房',
    locked: false,
    signTitle: '405 隔离病房',
    signSub: 'WARD 405',
    signSide: 1,
    openAngle: -Math.PI * 0.54,
  });
  addWallWithDoor(2.0, -5.2, 7.4, -5.2, 4.7, 1.34, {
    id: 'door_405_n',
    name: '405 北侧门',
    locked: false,
    startOpen: true,
    openAngle: Math.PI * 0.52,
  });

  // 大厅与主纵廊交界拱门门框 + 发光绿色“安全出口”灯箱
  const archTop = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.5, 0.3), mats.greenMetal);
  archTop.position.set(0, WALL_H - 0.25, 6.0);
  scene.add(archTop);

  const exitTex = createSignTexture('安 全 出 口', 'EXIT → 电梯大厅', '#093822', '#8dffbe', '#4fe398');
  const exitMat = new THREE.MeshStandardMaterial({
    map: exitTex,
    emissive: 0x1aff84,
    emissiveMap: exitTex,
    emissiveIntensity: 1.5,
  });
  const exitBox = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.28, 0.1), exitMat);
  exitBox.position.set(0, 2.75, 5.95);
  scene.add(exitBox);
  addGlowSprite(scene, 0x28ff8c, 1.5, 0.34, 0, 2.75, 5.88);
  registerVirtualLight(new THREE.Vector3(0, 2.65, 5.7), 0x28ff8c, 11.0, 10.5, 1.55);

  // =========================================================================
  // 3. 写实双开电梯与电子密码读卡面板
  // =========================================================================
  const elevLeft = new THREE.Mesh(new THREE.BoxGeometry(1.32, DOOR_H, 0.12), mats.metalDoor);
  elevLeft.position.set(-0.67, DOOR_H / 2, 12.02);
  scene.add(elevLeft);
  const elevRight = new THREE.Mesh(new THREE.BoxGeometry(1.32, DOOR_H, 0.12), mats.metalDoor);
  elevRight.position.set(0.67, DOOR_H / 2, 12.02);
  scene.add(elevRight);
  const elevCollider = addCollider(-1.35, 1.35, 11.86, 12.18, { id: 'elevator_gate' });

  // 电梯上方楼层数显屏（立体铁框 + 正面精准贴图，避免侧面纹理重复）
  const floorSignTex = createSignTexture('B4 · 封存层', 'NO SIGNAL', '#160707', '#ff3b3b', '#522222');
  const floorSignGroup = new THREE.Group();
  floorSignGroup.position.set(0, DOOR_H + 0.38, 11.86);
  floorSignGroup.add(new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.32, 0.08), mats.greyMetal));
  const floorFace = new THREE.Mesh(
    new THREE.PlaneGeometry(0.92, 0.26),
    new THREE.MeshStandardMaterial({
      map: floorSignTex,
      emissive: 0xff2222,
      emissiveMap: floorSignTex,
      emissiveIntensity: 0.95,
    })
  );
  floorFace.position.z = -0.044;
  floorFace.rotation.y = Math.PI; // 面向 -Z（面对站在大厅里的玩家）
  floorSignGroup.add(floorFace);
  scene.add(floorSignGroup);

  // 电梯内顶部冷光灯与呼梯关门开关
  registerVirtualLight(new THREE.Vector3(0, 2.95, 13.5), 0xd9f2ec, 15.0, 9.5, 1.5);
  const elevPanelInner = new THREE.Mesh(
    new THREE.BoxGeometry(0.22, 0.42, 0.06),
    new THREE.MeshStandardMaterial({ color: 0x2c3633, emissive: 0x164a34, emissiveIntensity: 0.8 })
  );
  elevPanelInner.position.set(1.38, 1.35, 13.4);
  elevPanelInner.rotation.y = -Math.PI / 2;
  scene.add(elevPanelInner);

  // 大厅电梯密码锁与读卡面板（X=1.78, Z=11.85）
  const keypadGroup = new THREE.Group();
  keypadGroup.position.set(1.78, 1.38, 11.84);
  const kpBody = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.44, 0.09), mats.greyMetal);
  keypadGroup.add(kpBody);
  const kpLedMat = new THREE.MeshStandardMaterial({
    color: 0xff2222,
    emissive: 0xff1818,
    emissiveIntensity: 2.4,
  });
  const kpLed = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.07, 0.02), kpLedMat);
  kpLed.position.set(0, 0.14, -0.048);
  keypadGroup.add(kpLed);
  // 模拟3x4金属按键阵列
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 3; c++) {
      const btn = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.036, 0.02), mats.brass);
      btn.position.set((c - 1) * 0.062, 0.03 - r * 0.055, -0.048);
      keypadGroup.add(btn);
    }
  }
  scene.add(keypadGroup);
  const kpGlow = addGlowSprite(scene, 0xff2626, 0.55, 0.55, 1.78, 1.52, 11.76).material;

  const elevatorState = {
    openProgress: 0,
    isOpen: false,
    leftMesh: elevLeft,
    rightMesh: elevRight,
    collider: elevCollider,
    ledMat: kpLedMat,
    kpGlow,
    code: elevatorCode,
  };

  interactables.push({
    id: 'elevator_keypad',
    type: 'keypad',
    label: '电梯密码与磁卡终端',
    mesh: kpBody,
    pos: new THREE.Vector3(1.78, 1.38, 11.84),
    radius: 2.3,
    data: elevatorState,
  });

  // =========================================================================
  // 4. 荧光灯管与应急照明系统（带物理故障闪烁）
  // =========================================================================
  const addCeilingLamp = (x, z, opts = {}) => {
    const group = new THREE.Group();
    group.position.set(x, WALL_H - 0.06, z);
    const housing = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.07, 0.2), mats.greyMetal);
    group.add(housing);

    const colorHex = opts.color ?? 0xd8f0e8;
    const tubeMat = new THREE.MeshStandardMaterial({
      color: colorHex,
      emissive: colorHex,
      emissiveIntensity: opts.baseIntensity ? 1.8 : 0.12,
      roughness: 0.25,
    });
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 1.1, 8), tubeMat);
    tube.rotation.z = Math.PI / 2;
    tube.position.y = -0.04;
    if (opts.rotateY) group.rotation.y = opts.rotateY;
    scene.add(group);
    group.add(tube);

    const halo = addGlowSprite(group, colorHex, 1.65, opts.baseIntensity ? 0.26 : 0.05, 0, -0.08, 0);
    // 适配新版 Three.js 物理光照单位（将原有相对亮度乘以 9.5 映射为真实的流明照度）
    const physBase = (opts.baseIntensity ?? 1.2) * 9.5;
    const physBoost = (opts.powerBoostIntensity ?? (opts.baseIntensity ?? 1.2)) * 10.5;
    const light = registerVirtualLight(
      new THREE.Vector3(x, WALL_H - 0.3, z),
      colorHex,
      physBase,
      (opts.dist ?? 8.8) * 1.45,
      1.55
    );

    const lampObj = {
      id: opts.id || null,
      light,
      tubeMat,
      haloMat: halo.material,
      baseColor: new THREE.Color(colorHex),
      baseIntensity: physBase,
      powerBoostIntensity: physBoost,
      flickerMode: opts.flickerMode || 'steady', // 'steady' | 'faulty' | 'dead' | 'red404'
      phase: Math.random() * 100,
      broken: false,
    };
    flickers.push(lampObj);
    return lampObj;
  };

  // 值班室暖白暗灯 + 桌面绿台灯
  addCeilingLamp(-7.0, 9.0, { color: 0xe6e0c8, baseIntensity: 1.45, dist: 8.5 });
  // 主大厅灯
  addCeilingLamp(0, 9.0, { color: 0xcbe3db, baseIntensity: 1.05, powerBoostIntensity: 1.65, dist: 9.5, flickerMode: 'faulty' });
  // 主纵廊三盏标志性长廊日光灯（中间那盏将在进入时触发爆灭惊吓！）
  addCeilingLamp(0, 3.2, { id: 'lamp_corridor_1', color: 0xcde8e0, baseIntensity: 1.1, powerBoostIntensity: 1.5, dist: 8.2, rotateY: Math.PI / 2 });
  addCeilingLamp(0, -1.6, { id: 'lamp_corridor_mid', color: 0xcde8e0, baseIntensity: 0.95, powerBoostIntensity: 1.35, dist: 8.0, flickerMode: 'faulty', rotateY: Math.PI / 2 });
  addCeilingLamp(0, -6.4, { id: 'lamp_corridor_north', color: 0xff4538, baseIntensity: 1.35, powerBoostIntensity: 1.75, dist: 7.5, flickerMode: 'faulty', rotateY: Math.PI / 2 });
  // 东西中横廊与外环廊应急微光
  addCeilingLamp(5.2, 0, { color: 0xc6dbd4, baseIntensity: 0.55, powerBoostIntensity: 1.35, dist: 8.0 });
  addCeilingLamp(-5.2, 0, { color: 0xc6dbd4, baseIntensity: 0.5, powerBoostIntensity: 1.35, dist: 8.0, flickerMode: 'faulty' });
  addCeilingLamp(8.7, 3.5, { color: 0xaec9c2, baseIntensity: 0.45, powerBoostIntensity: 1.1, dist: 7.5, rotateY: Math.PI / 2 });
  addCeilingLamp(8.7, -5.6, { color: 0xaec9c2, baseIntensity: 0.4, powerBoostIntensity: 1.05, dist: 7.5, rotateY: Math.PI / 2 });
  addCeilingLamp(-8.7, -3.5, { color: 0xaec9c2, baseIntensity: 0.4, powerBoostIntensity: 1.05, dist: 7.5, rotateY: Math.PI / 2 });
  // 房间内照明
  addCeilingLamp(4.7, 4.4, { color: 0xe6c88a, baseIntensity: 0.95, powerBoostIntensity: 1.65, dist: 7.5 }); // 403 配电间暖黄故障灯
  addCeilingLamp(-4.7, 3.8, { color: 0xbcd8d1, baseIntensity: 0.35, powerBoostIntensity: 1.4, dist: 7.2 }); // 401 档案室
  addCeilingLamp(-4.7, -3.4, { color: 0xb7e2df, baseIntensity: 0.4, powerBoostIntensity: 1.2, dist: 7.0 }); // 402 药房
  addCeilingLamp(4.7, -3.4, { color: 0x99b5ae, baseIntensity: 0.45, powerBoostIntensity: 0.95, dist: 7.0, flickerMode: 'faulty' }); // 405 病房

  // 404 封存室专属：摇摆吊挂深红防爆灯（投射极强心理压迫光影）
  const redPendulum = new THREE.Group();
  redPendulum.position.set(0, WALL_H, -11.2);
  const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 1.05, 6), mats.rustMetal);
  cord.position.y = -0.525;
  redPendulum.add(cord);
  const cage = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.22, 12), mats.rustMetal);
  cage.position.y = -1.02;
  redPendulum.add(cage);
  const bulb404 = new THREE.Mesh(
    new THREE.SphereGeometry(0.09, 10, 10),
    new THREE.MeshStandardMaterial({ color: 0xff2222, emissive: 0xff1111, emissiveIntensity: 3.0 })
  );
  bulb404.position.y = -1.14;
  redPendulum.add(bulb404);
  const redLight404 = registerVirtualLight(new THREE.Vector3(0, WALL_H - 1.2, -11.2), 0xff1e16, 22.0, 13.5, 1.5);
  redLight404.priority = 2;
  addGlowSprite(redPendulum, 0xff2418, 1.35, 0.55, 0, -1.14, 0);
  scene.add(redPendulum);
  animatedProps.push((t) => {
    redPendulum.rotation.z = Math.sin(t * 1.35) * 0.14;
    redPendulum.rotation.x = Math.cos(t * 0.92) * 0.06;
    redLight404.pos.set(Math.sin(redPendulum.rotation.z) * 1.1, WALL_H - 1.2, -11.2);
  });

  // =========================================================================
  // 5. 辅助建模工厂：铁皮躲藏柜、可拾取发光物品、笔记纸页、病床、轮椅、香案
  // =========================================================================

  // 5A. 可进入躲藏的铁皮柜（带门扇百叶窗，躲入时视角位于柜内透过缝隙观察外面！）
  const addHidingLocker = (id, x, z, rotY) => {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = rotY;

    // 柜体后板、左右侧板、顶板、底板（内部中空，玩家真的站在铁柜里面！）
    const back = new THREE.Mesh(new THREE.BoxGeometry(0.84, 2.08, 0.05), mats.greenMetal);
    back.position.set(0, 1.04, -0.36);
    g.add(back);
    [-0.4, 0.4].forEach(sx => {
      const side = new THREE.Mesh(new THREE.BoxGeometry(0.05, 2.08, 0.74), mats.greenMetal);
      side.position.set(sx, 1.04, 0);
      side.castShadow = true;
      g.add(side);
    });
    const top = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.06, 0.78), mats.greenMetal);
    top.position.set(0, 2.08, 0);
    g.add(top);

    // 柜门（上半部分做真实的横向百叶透视缝隙，躲进去能清清楚楚看到鬼走过！）
    const doorPivot = new THREE.Group();
    doorPivot.position.set(-0.39, 0, 0.36);
    const doorLower = new THREE.Mesh(new THREE.BoxGeometry(0.78, 1.24, 0.04), mats.greenMetal);
    doorLower.position.set(0.39, 0.62, 0);
    doorPivot.add(doorLower);
    const doorUpper = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.24, 0.04), mats.greenMetal);
    doorUpper.position.set(0.39, 1.94, 0);
    doorPivot.add(doorUpper);
    // 百叶缝横条（Y 1.24 ~ 1.82 留出真实窥视缝隙）
    for (let i = 0; i < 4; i++) {
      const slat = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.045, 0.04), mats.greenMetal);
      slat.position.set(0.39, 1.31 + i * 0.145, 0);
      slat.rotation.x = 0.22;
      doorPivot.add(slat);
    }
    // 门侧边框与银色拉手
    [-0.02, 0.76].forEach(lx => {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.62, 0.045), mats.greenMetal);
      rail.position.set(lx + 0.02, 1.54, 0);
      doorPivot.add(rail);
    });
    const pull = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.14, 0.06), mats.greyMetal);
    pull.position.set(0.7, 1.06, 0.03);
    doorPivot.add(pull);
    g.add(doorPivot);
    scene.add(g);

    const forward = new THREE.Vector3(Math.sin(rotY), 0, Math.cos(rotY));
    const exitPos = new THREE.Vector3(x, 0, z).addScaledVector(forward, 1.02);
    const insidePos = new THREE.Vector3(x, 0, z).addScaledVector(forward, 0.02);

    const col = addCollider(x - 0.45, x + 0.45, z - 0.45, z + 0.45, { id });
    const lockerObj = {
      id,
      doorPivot,
      insidePos,
      exitPos,
      lookYaw: rotY,
      collider: col,
      doorAngle: 0,
      targetAngle: 0,
    };
    lockers.push(lockerObj);
    interactables.push({
      id,
      type: 'locker',
      label: '躲入铁皮衣柜',
      mesh: doorLower,
      pos: new THREE.Vector3(x, 1.2, z).addScaledVector(forward, 0.35),
      radius: 2.15,
      data: lockerObj,
    });
  };

  // 全图分布 5 个战略躲藏柜
  addHidingLocker('locker_duty', -9.45, 11.1, Math.PI / 2);       // 值班室西南角
  addHidingLocker('locker_corridor', -1.5, 2.7, Math.PI / 2);     // 主纵廊西侧壁边
  addHidingLocker('locker_403', 6.85, 6.45, Math.PI);             // 403 配电间
  addHidingLocker('locker_401', -6.85, 5.1, Math.PI / 2);         // 401 档案室
  addHidingLocker('locker_405', 6.85, -3.4, -Math.PI / 2);        // 405 病房

  // 5B. 笔记文件工厂（泛黄文件夹/病历纸，带微弱可辨识高光便于手电扫见）
  const addNoteProp = (id, title, body, x, y, z, rotY = 0) => {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.y = rotY;
    const paper = new THREE.Mesh(
      new THREE.BoxGeometry(0.24, 0.012, 0.32),
      new THREE.MeshStandardMaterial({
        color: 0xd6c79c,
        emissive: 0x2b2416,
        emissiveIntensity: 0.45,
        roughness: 0.88,
      })
    );
    g.add(paper);
    const clip = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.018, 0.03), mats.rustMetal);
    clip.position.set(0, 0.008, -0.14);
    g.add(clip);
    scene.add(g);

    interactables.push({
      id,
      type: 'note',
      label: `阅读《${title}》`,
      mesh: paper,
      pos: new THREE.Vector3(x, y, z),
      radius: 2.2,
      data: { id, title, body, group: g, read: false },
    });
  };

  // 5C. 关键拾取道具工厂（手电、保险丝、两把钥匙、电梯磁卡）
  const addPickupItem = (id, label, x, y, z, meshBuilder) => {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    const mainMesh = meshBuilder(g);
    // 极微弱的暖光晕引导，让写实场景里的关键道具在暗处清晰可辨且零光源着色开销
    addGlowSprite(g, 0xffdd9a, 0.52, 0.42, 0, 0.14, 0);
    scene.add(g);

    interactables.push({
      id,
      type: 'item',
      label: `拾取 ${label}`,
      mesh: mainMesh,
      pos: new THREE.Vector3(x, y, z),
      radius: 2.25,
      data: { id, label, group: g, picked: false },
    });
    return g;
  };

  // 5D. 通用写实办公桌/工作台
  const addTable = (x, z, w, d, h = 0.78, mat = mats.greenMetal, rotY = 0) => {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = rotY;
    const top = new THREE.Mesh(new THREE.BoxGeometry(w, 0.06, d), mat);
    top.position.y = h;
    top.castShadow = true;
    top.receiveShadow = true;
    g.add(top);
    const legGeo = new THREE.BoxGeometry(0.06, h, 0.06);
    [[-w / 2 + 0.07, -d / 2 + 0.07], [w / 2 - 0.07, -d / 2 + 0.07], [-w / 2 + 0.07, d / 2 - 0.07], [w / 2 - 0.07, d / 2 - 0.07]].forEach(([lx, lz]) => {
      const leg = new THREE.Mesh(legGeo, mat);
      leg.position.set(lx, h / 2, lz);
      g.add(leg);
    });
    scene.add(g);
    const cw = Math.abs(Math.cos(rotY)) > 0.5 ? w : d;
    const cd = Math.abs(Math.cos(rotY)) > 0.5 ? d : w;
    addCollider(x - cw / 2, x + cw / 2, z - cd / 2, z + cd / 2);
    return g;
  };

  // 5E. 老式铁艺病床
  const addHospitalBed = (x, z, rotY = 0, bloody = false) => {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = rotY;
    const frame = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.1, 2.05), mats.greyMetal);
    frame.position.y = 0.52;
    g.add(frame);
    const mattressMat = bloody
      ? new THREE.MeshStandardMaterial({ color: 0x705650, roughness: 0.94 })
      : mats.dirtyWhiteCloth;
    const mattress = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.16, 1.94), mattressMat);
    mattress.position.y = 0.65;
    mattress.receiveShadow = true;
    g.add(mattress);
    const pillow = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.12, 0.34), mats.dirtyWhiteCloth);
    pillow.position.set(0, 0.77, -0.72);
    g.add(pillow);
    // 床头床尾金属栏杆
    [-0.99, 0.99].forEach(bz => {
      const railTop = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 1.02, 8), mats.greyMetal);
      railTop.rotation.z = Math.PI / 2;
      railTop.position.set(0, 1.12, bz);
      g.add(railTop);
      [-0.48, -0.16, 0.16, 0.48].forEach(bx => {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 1.12, 8), mats.greyMetal);
        post.position.set(bx, 0.56, bz);
        g.add(post);
      });
    });
    scene.add(g);
    const cw = Math.abs(Math.cos(rotY)) > 0.5 ? 1.1 : 2.1;
    const cd = Math.abs(Math.cos(rotY)) > 0.5 ? 2.1 : 1.1;
    addCollider(x - cw / 2, x + cw / 2, z - cd / 2, z + cd / 2);
    return g;
  };

  // =========================================================================
  // 6. 逐房间写实布景与关键剧情物件装配
  // =========================================================================

  // ---------- A. 值班室 (Duty Room) ----------
  addTable(-7.8, 7.6, 2.2, 0.95, 0.78, mats.greenMetal);

  // 老式绿色玻璃罩银行家台灯（温暖局域光，极大增加出生第一眼的写实电影氛围！）
  const lampBase = new THREE.Group();
  lampBase.position.set(-8.55, 0.81, 7.38);
  lampBase.add(new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.11, 0.04, 12), mats.brass));
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.34, 8), mats.brass);
  stem.position.y = 0.18;
  lampBase.add(stem);
  const shade = new THREE.Mesh(
    new THREE.CylinderGeometry(0.07, 0.13, 0.12, 12, 1, false, 0, Math.PI * 2),
    new THREE.MeshStandardMaterial({ color: 0x1e6e42, emissive: 0x1a7542, emissiveIntensity: 1.4, roughness: 0.25 })
  );
  shade.position.set(0.04, 0.36, 0);
  shade.rotation.z = -0.25;
  lampBase.add(shade);
  addGlowSprite(lampBase, 0xffd592, 0.72, 0.45, 0.05, 0.3, 0.05);
  registerVirtualLight(new THREE.Vector3(-8.5, 1.15, 7.55), 0xffcf88, 14.0, 8.8, 1.5);
  scene.add(lampBase);

  // 老式红色拨盘电话（一开局猛烈响铃，接听推动第一幕！）
  const phoneGroup = new THREE.Group();
  phoneGroup.position.set(-7.65, 0.81, 7.65);
  const redBakelite = new THREE.MeshStandardMaterial({ color: 0x8f1717, roughness: 0.35, metalness: 0.15 });
  const phoneBody = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.11, 0.21), redBakelite);
  phoneBody.position.y = 0.055;
  phoneGroup.add(phoneBody);
  const dial = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.02, 16), mats.dirtyWhiteCloth);
  dial.position.set(0, 0.105, 0.04);
  dial.rotation.x = 0.42;
  phoneGroup.add(dial);
  const handset = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.26, 10), redBakelite);
  handset.rotation.z = Math.PI / 2;
  handset.position.set(0, 0.145, -0.02);
  phoneGroup.add(handset);
  scene.add(phoneGroup);

  const phoneState = { answered: false, ringing: true, group: phoneGroup, handset };
  animatedProps.push((t) => {
    if (phoneState.ringing) {
      handset.position.y = 0.145 + Math.abs(Math.sin(t * 48)) * 0.018;
      handset.rotation.y = Math.sin(t * 56) * 0.07;
    } else {
      handset.position.y = 0.145;
      handset.rotation.y = 0;
    }
  });
  interactables.push({
    id: 'duty_phone',
    type: 'phone',
    label: '接听值班红色电话',
    mesh: phoneBody,
    pos: new THREE.Vector3(-7.65, 0.9, 7.65),
    radius: 2.35,
    data: phoneState,
  });

  // 桌面可拾取老式黑色手电筒
  addPickupItem('item_flashlight', '老式强光手电筒', -7.05, 0.84, 7.82, (g) => {
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.024, 0.24, 12), mats.greyMetal);
    body.rotation.z = Math.PI / 2;
    body.rotation.y = 0.4;
    g.add(body);
    const head = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.028, 0.06, 12), mats.greyMetal);
    head.rotation.z = Math.PI / 2;
    head.rotation.y = 0.4;
    head.position.set(0.11, 0, -0.045);
    g.add(head);
    return body;
  });

  // 笔记 #1：《夜班值守守则》
  addNoteProp(
    'note_1',
    '夜班值守守则（1998.11）',
    `【四号地下档案层 · 夜班守则】\n\n1. 若半夜听到金属拖地声，立刻按 [F] 熄灭手电，切勿奔跑，可按 [C] 蹲伏或躲入铁皮衣柜。\n2. “四号病患”畏惧高流明强光——危急时刻按 [Q] 或鼠标右键触发手电强光爆闪，可暂时逼退它并争取逃生时间。\n3. 今晚备用电源跳闸，401 档案室与电梯已断电锁定。请先前往东侧 [403 配电室] 补齐保险丝并合闸。\n4. 电梯需要「总控磁卡」与「4位应急密码」方可撤离。`,
    -8.15, 0.82, 7.85, 0.15
  );

  // CRT 复古闭路监控双屏
  const crtController = createCRTMonitorTexture();
  const crtGroup = new THREE.Group();
  crtGroup.position.set(-6.95, 0.81, 7.35);
  crtGroup.rotation.y = -0.35;
  const crtCase = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.38, 0.42), mats.greyMetal);
  crtCase.position.y = 0.19;
  crtGroup.add(crtCase);
  const crtScreen = new THREE.Mesh(
    new THREE.PlaneGeometry(0.36, 0.27),
    new THREE.MeshStandardMaterial({
      map: crtController.texture,
      emissive: 0x38ffaa,
      emissiveMap: crtController.texture,
      emissiveIntensity: 0.9,
      roughness: 0.22,
    })
  );
  crtScreen.position.set(0, 0.2, 0.214);
  crtGroup.add(crtScreen);
  addGlowSprite(crtGroup, 0x4effb8, 0.85, 0.28, 0, 0.22, 0.28);
  scene.add(crtGroup);

  // 公告栏（立体木框 + 精准面向 +X 的贴图，挂在值班室西墙 X=-9.85）
  const boardGroup = new THREE.Group();
  boardGroup.position.set(-9.85, 1.72, 8.8);
  boardGroup.add(new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.98, 1.54), mats.darkWood));
  const boardFace = new THREE.Mesh(
    new THREE.PlaneGeometry(1.46, 0.9),
    new THREE.MeshStandardMaterial({ map: createBulletinBoardTexture(), roughness: 0.85 })
  );
  boardFace.position.x = 0.028;
  boardFace.rotation.y = Math.PI / 2;
  boardGroup.add(boardFace);
  scene.add(boardGroup);

  // 老式石英挂钟（秒针走动，触发红警后会诡异倒转！）
  const clockGroup = new THREE.Group();
  clockGroup.position.set(-6.8, 2.38, 6.16);
  const clockRim = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.06, 24), mats.darkWood);
  clockRim.rotation.x = Math.PI / 2;
  clockGroup.add(clockRim);
  const clockFace = new THREE.Mesh(new THREE.CircleGeometry(0.21, 24), mats.dirtyWhiteCloth);
  clockFace.position.z = 0.032;
  clockGroup.add(clockFace);
  const secHand = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.17, 0.01), new THREE.MeshBasicMaterial({ color: 0xaa1111 }));
  secHand.position.set(0, 0.06, 0.04);
  const secPivot = new THREE.Group();
  secPivot.add(secHand);
  clockGroup.add(secPivot);
  scene.add(clockGroup);

  // ---------- B. 主纵廊写实诡异意象：老式轮椅（会趁你不注意移动！）+ 中式红布香案 ----------
  const wheelchair = new THREE.Group();
  wheelchair.position.set(1.18, 0, 1.85);
  wheelchair.rotation.y = -Math.PI * 0.72;
  const wcSeat = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.06, 0.52), mats.darkWood);
  wcSeat.position.y = 0.5;
  wheelchair.add(wcSeat);
  const wcBack = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.56, 0.06), mats.darkWood);
  wcBack.position.set(0, 0.78, -0.24);
  wheelchair.add(wcBack);
  [-0.31, 0.31].forEach(wx => {
    const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.025, 8, 20), mats.rustMetal);
    wheel.rotation.y = Math.PI / 2;
    wheel.position.set(wx, 0.34, -0.05);
    wheelchair.add(wheel);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.04, 0.5), mats.greyMetal);
    arm.position.set(wx, 0.72, 0);
    wheelchair.add(arm);
  });
  scene.add(wheelchair);

  // 中式红布旧神龛香案（主纵廊西侧 X=-1.52, Z=-3.5，两支长香冒着红火星与袅袅上升青烟！）
  const altar = new THREE.Group();
  altar.position.set(-1.52, 0, -3.55);
  altar.rotation.y = Math.PI / 2;
  const altarTable = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.86, 0.56), mats.darkWood);
  altarTable.position.y = 0.43;
  altar.add(altarTable);
  const altarCloth = new THREE.Mesh(new THREE.BoxGeometry(1.08, 0.48, 0.6), mats.redCloth);
  altarCloth.position.set(0, 0.64, 0.01);
  altar.add(altarCloth);
  const censer = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.08, 0.14, 14), mats.brass);
  censer.position.set(0, 0.94, 0.04);
  altar.add(censer);
  // 三柱线香 + 暗红燃烧火星
  [-0.04, 0, 0.04].forEach((ix, idx) => {
    const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, 0.24, 6), mats.darkWood);
    stick.position.set(ix, 1.09, 0.04);
    stick.rotation.z = (idx - 1) * 0.07;
    altar.add(stick);
    const ember = new THREE.Mesh(
      new THREE.SphereGeometry(0.011, 6, 6),
      new THREE.MeshBasicMaterial({ color: 0xff4010 })
    );
    ember.position.set(ix - (idx - 1) * 0.008, 1.21, 0.04);
    altar.add(ember);
  });
  // 贴在香案上方墙面的泛黄敕令符纸
  const talisman = new THREE.Mesh(
    new THREE.PlaneGeometry(0.24, 0.48),
    new THREE.MeshStandardMaterial({ map: mats.talismanTex, roughness: 0.9, side: THREE.DoubleSide })
  );
  talisman.position.set(0, 1.65, -0.34);
  altar.add(talisman);
  const emberLight = registerVirtualLight(new THREE.Vector3(-1.35, 1.28, -3.55), 0xff4c1a, 8.5, 7.2, 1.6);
  addGlowSprite(altar, 0xff5a22, 0.46, 0.48, 0, 1.22, 0.04);
  scene.add(altar);
  addCollider(-1.9, -1.15, -4.15, -2.95);

  // 香炉实时袅袅青烟粒子
  const smokeCount = 24;
  const smokePositions = new Float32Array(smokeCount * 3);
  const smokePhase = new Float32Array(smokeCount);
  for (let i = 0; i < smokeCount; i++) {
    smokePhase[i] = i / smokeCount;
  }
  const smokeGeo = new THREE.BufferGeometry();
  smokeGeo.setAttribute('position', new THREE.BufferAttribute(smokePositions, 3));
  const smokePoints = new THREE.Points(
    smokeGeo,
    new THREE.PointsMaterial({
      map: mats.softParticleTex,
      color: 0xb6c7c2,
      size: 0.24,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
    })
  );
  scene.add(smokePoints);
  animatedProps.push((t) => {
    const posAttr = smokeGeo.attributes.position;
    for (let i = 0; i < smokeCount; i++) {
      const life = (smokePhase[i] + t * 0.22) % 1;
      posAttr.setXYZ(
        i,
        -1.48 + Math.sin(t * 1.4 + i) * 0.08 * life,
        1.22 + life * 1.35,
        -3.55 + Math.cos(t * 1.1 + i * 0.7) * 0.08 * life
      );
    }
    posAttr.needsUpdate = true;
    emberLight.intensity = 7.2 + Math.sin(t * 9.5) * 1.6;
  });

  // ---------- C. 403 配电室 (Power Room: X[2..7.4], Z[1.6..7.2]) ----------
  // 高压配电总柜（东墙 X=7.0, Z=3.8）含物理旋转拉杆与缺失保险丝槽
  const breakerGroup = new THREE.Group();
  breakerGroup.position.set(7.08, 1.45, 3.8);
  breakerGroup.rotation.y = -Math.PI / 2;
  const boxMesh = new THREE.Mesh(new THREE.BoxGeometry(0.92, 1.18, 0.34), mats.greyMetal);
  boxMesh.castShadow = true;
  breakerGroup.add(boxMesh);
  // 保险丝安装位（初始空缺暗红灯，装入后亮琥珀，合闸后变鲜绿）
  const fuseSlotMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(0.032, 0.032, 0.22, 10),
    new THREE.MeshStandardMaterial({ color: 0xd9a84e, emissive: 0xffa622, emissiveIntensity: 0.6, metalness: 0.8, roughness: 0.3 })
  );
  fuseSlotMesh.position.set(-0.22, 0.1, 0.19);
  fuseSlotMesh.visible = false; // 插入保险丝后显现！
  breakerGroup.add(fuseSlotMesh);

  const breakerLedMat = new THREE.MeshStandardMaterial({ color: 0xff2222, emissive: 0xff1515, emissiveIntensity: 2.5 });
  const breakerLed = new THREE.Mesh(new THREE.SphereGeometry(0.045, 10, 10), breakerLedMat);
  breakerLed.position.set(0.24, 0.38, 0.19);
  breakerGroup.add(breakerLed);

  const leverPivot = new THREE.Group();
  leverPivot.position.set(0.24, 0.0, 0.18);
  const leverArm = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.42, 0.05), mats.rustMetal);
  leverArm.position.y = -0.18;
  leverPivot.add(leverArm);
  const leverGrip = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.18, 10), new THREE.MeshStandardMaterial({ color: 0xa61c1c, roughness: 0.4 }));
  leverGrip.rotation.z = Math.PI / 2;
  leverGrip.position.set(0, -0.38, 0.04);
  leverPivot.add(leverGrip);
  leverPivot.rotation.x = 0.65; // 断开位朝下倾斜
  breakerGroup.add(leverPivot);
  scene.add(breakerGroup);

  const breakerGlow = registerVirtualLight(new THREE.Vector3(6.68, 1.75, 3.8), 0xff2818, 9.5, 7.5, 1.6);
  addGlowSprite(breakerGroup, 0xff2818, 0.55, 0.45, 0.24, 0.38, 0.22);

  const powerPanelState = {
    fuseInserted: false,
    powerOn: false,
    fuseMesh: fuseSlotMesh,
    leverPivot,
    ledMat: breakerLedMat,
    glow: breakerGlow,
  };
  interactables.push({
    id: 'power_breaker',
    type: 'breaker',
    label: '高压总配电闸（缺少保险丝）',
    mesh: boxMesh,
    pos: new THREE.Vector3(7.0, 1.45, 3.8),
    radius: 2.4,
    data: powerPanelState,
  });

  // 配电室角落工具桌 + 「高压保险丝」拾取物
  addTable(3.2, 6.25, 1.6, 0.78, 0.78, mats.rustMetal);
  addPickupItem('item_fuse', '高压铜芯保险丝', 3.05, 0.85, 6.22, (g) => {
    const body = new THREE.Mesh(
      new THREE.CylinderGeometry(0.036, 0.036, 0.24, 12),
      new THREE.MeshStandardMaterial({ color: 0xd9bb72, emissive: 0x3b2c0c, emissiveIntensity: 0.7, metalness: 0.65, roughness: 0.3 })
    );
    body.rotation.z = Math.PI / 2;
    g.add(body);
    [-0.1, 0.1].forEach(cx => {
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, 0.05, 12), mats.brass);
      cap.rotation.z = Math.PI / 2;
      cap.position.x = cx;
      g.add(cap);
    });
    return body;
  });

  // 大型工业发电机占位
  const genMesh = new THREE.Mesh(new THREE.BoxGeometry(1.25, 1.1, 1.75), mats.greenMetal);
  genMesh.position.set(5.3, 0.55, 6.0);
  genMesh.castShadow = true;
  scene.add(genMesh);
  addCollider(4.65, 5.95, 5.1, 6.9);

  // ---------- D. 405 废弃旧病房 (X[2..7.4], Z[-5.2..-1.6]) ----------
  addHospitalBed(3.35, -3.5, Math.PI / 2, false);
  // 输液架
  const ivStand = new THREE.Group();
  ivStand.position.set(3.2, 0, -2.55);
  ivStand.add(new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.02, 1.95, 8), mats.greyMetal)).position.y = 0.975;
  const ivBottle = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.18, 10), mats.glass);
  ivBottle.position.set(0.14, 1.76, 0);
  ivStand.add(ivBottle);
  scene.add(ivStand);

  // 隐藏笔记 #2（在 405 病床头小柜上）
  addTable(2.65, -2.55, 0.56, 0.56, 0.68, mats.greenMetal);
  addNoteProp(
    'note_2',
    '停电前夜的护理记录',
    `【1998年11月3日 · 405隔离病房值班护士】\n\n四号房的金属敲击声停了一整天，大家以为彻底安静了。\n直到凌晨零点整，走廊里的老式轮椅自己滑到了配电间门外。\n它听不见极轻的呼吸，但绝不能让手电光一直照着走廊——灯光会把它直接引过来。`,
    2.65, 0.72, -2.55, 0.3
  );

  // ---------- E. 401 档案室 (X[-7.4..-2.0], Z[1.6..6.0]) ----------
  // 两排高耸铁皮档案柜
  const addShelf = (x, z, rotY = 0) => {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = rotY;
    const body = new THREE.Mesh(new THREE.BoxGeometry(1.7, 2.25, 0.48), mats.greyMetal);
    body.position.y = 1.125;
    body.castShadow = true;
    g.add(body);
    // 牛皮纸档案盒视觉分层
    const boxMat = new THREE.MeshStandardMaterial({ color: 0x8f7a56, roughness: 0.9 });
    for (let row = 0; row < 4; row++) {
      const strip = new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.28, 0.51), boxMat);
      strip.position.y = 0.36 + row * 0.5;
      g.add(strip);
    }
    scene.add(g);
    const cw = Math.abs(Math.cos(rotY)) > 0.5 ? 1.72 : 0.52;
    const cd = Math.abs(Math.cos(rotY)) > 0.5 ? 0.52 : 1.72;
    addCollider(x - cw / 2, x + cw / 2, z - cd / 2, z + cd / 2);
  };
  addShelf(-2.6, 3.6, Math.PI / 2);
  addShelf(-6.7, 3.1, Math.PI / 2);

  // 401 中心档案阅读桌 + 笔记 #3（揭示电梯密码前两位！）+ 「402 药房铜钥匙」
  addTable(-4.6, 4.45, 1.85, 0.92, 0.78, mats.darkWood);
  const codeFirstTwo = elevatorCode.slice(0, 2);
  const codeLastTwo = elevatorCode.slice(2, 4);

  addNoteProp(
    'note_3',
    '1998.11.04 紧急封存档案',
    `【绝密 · 四号地下层撤离记录】\n\n收容失败。总闸恢复后仅剩主电梯可供撤离。\n为防止失控人员误触，四位电梯应急密码被拆分为两半：\n\n  ▶ 密码前两位：【 ${codeFirstTwo} 】\n  ▶ 密码后两位：已由药剂师用红笔标注在 [402 废弃药房] 的 X 光观片灯箱上。\n\n总控磁卡与最后的封存档案仍锁在最北端的 [404 封存室] 内。`,
    -4.95, 0.82, 4.42, -0.18
  );

  addPickupItem('item_key402', '402 药房铜钥匙', -4.15, 0.84, 4.5, (g) => {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.038, 0.01, 8, 14), mats.brass);
    ring.rotation.x = Math.PI / 2;
    g.add(ring);
    const shaft = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.015, 0.022), mats.brass);
    shaft.position.set(0.09, 0, 0);
    g.add(shaft);
    const tooth = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.015, 0.04), mats.brass);
    tooth.position.set(0.14, 0, 0.022);
    g.add(tooth);
    return shaft;
  });

  // ---------- F. 402 废弃药房 (X[-7.4..-2.0], Z[-5.2..-1.6]) ----------
  // 标志性发冷白光的 X 光观片灯箱（立体金属外框 + 精准朝向 +X 的发光胶片面板！）
  const xrayTex = createXRayLightboxTexture(codeLastTwo);
  const xrayGroup = new THREE.Group();
  xrayGroup.position.set(-7.22, 1.62, -3.4);
  const xrayFrame = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.76, 1.48), mats.greyMetal);
  xrayGroup.add(xrayFrame);
  const xrayMat = new THREE.MeshStandardMaterial({
    map: xrayTex,
    emissive: 0xaaf5f0,
    emissiveMap: xrayTex,
    emissiveIntensity: 1.35,
    roughness: 0.18,
  });
  const xrayBox = new THREE.Mesh(new THREE.PlaneGeometry(1.38, 0.68), xrayMat);
  xrayBox.position.x = 0.064;
  xrayBox.rotation.y = Math.PI / 2;
  xrayGroup.add(xrayBox);
  scene.add(xrayGroup);
  const xrayLight = registerVirtualLight(new THREE.Vector3(-6.6, 1.62, -3.4), 0xb2f7f2, 15.0, 9.5, 1.5);
  xrayLight.priority = 1.5;

  interactables.push({
    id: 'xray_lightbox',
    type: 'inspect',
    label: '查看 X 光观片灯箱',
    mesh: xrayBox,
    pos: new THREE.Vector3(-7.15, 1.6, -3.4),
    radius: 2.5,
    data: {
      title: '402 药房 · X 光观片灯箱',
      body: `冷白色的观片灯箱上挂着编号 NO.04 的异常颅骨与胸腔片。\n\n右侧胸片上，有人用颤抖的红笔记号笔重重圈出了两位数字：\n\n  ▶ 电梯应急密码后两位：【 ${codeLastTwo} 】\n\n（已自动记录至你的随身档案笔记本 [Tab]）`,
      clueKey: 'codeLastTwo',
    },
  });

  // 不锈钢配药台 + 幽绿药瓶 + 染血「404 封存室铁钥匙」 + 隐藏笔记 #4
  addTable(-3.1, -3.4, 0.88, 2.1, 0.82, mats.greyMetal);
  // 几只微光玻璃药瓶
  const bottleMat = new THREE.MeshStandardMaterial({
    color: 0x2f7d5c,
    emissive: 0x0d3625,
    emissiveIntensity: 0.5,
    roughness: 0.18,
    transparent: true,
    opacity: 0.85,
  });
  [-4.1, -3.85, -3.65, -2.75].forEach((bz, idx) => {
    const bottle = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.045, 0.16 + (idx % 2) * 0.05, 10), bottleMat);
    bottle.position.set(-2.92, 0.93, bz);
    scene.add(bottle);
  });

  addPickupItem('item_key404', '404 封存室染血铁钥匙', -3.12, 0.89, -3.3, (g) => {
    const rustRed = new THREE.MeshStandardMaterial({ color: 0x73201b, metalness: 0.72, roughness: 0.42 });
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.046, 0.012, 8, 14), rustRed);
    ring.rotation.x = Math.PI / 2;
    g.add(ring);
    const shaft = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.018, 0.025), rustRed);
    shaft.position.set(0.11, 0, 0);
    g.add(shaft);
    const tag = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.008, 0.05), mats.redCloth);
    tag.position.set(-0.08, 0, 0.02);
    g.add(tag);
    return shaft;
  });

  addNoteProp(
    'note_4',
    '药剂师的遗言',
    `【402 药房 · 未寄出的字条】\n\n我把北侧后门的插销拉上了，从里面可以拉开直接通向西北长廊。\n当你拿到 404 室里的电梯总控磁卡那一刻，整层防灾警报会瞬间拉响——它再也不会巡逻，它会直接冲向你。\n提前记住去大厅的环形路线，别在死角回头！`,
    -3.15, 0.87, -2.85, 0.2
  );

  // ---------- G. 404 封存室 (X[-3.6..3.6], Z[-14.2..-8.0]) ----------
  // 居中染血铁艺病床
  addHospitalBed(-1.55, -11.4, 0, true);
  // 东侧病历翻倒铁桌
  addTable(1.9, -11.2, 0.95, 1.5, 0.78, mats.rustMetal);

  // 正北红布中式供案 + 开启铁盒 + 「电梯总控磁卡」 + 最终真相文档
  addTable(0, -13.1, 1.55, 0.76, 0.84, mats.darkWood);
  const cloth404 = new THREE.Mesh(new THREE.BoxGeometry(1.58, 0.45, 0.8), mats.redCloth);
  cloth404.position.set(0, 0.65, -13.1);
  scene.add(cloth404);
  // 两根高红烛台
  [-0.58, 0.58].forEach(cx => {
    const candle = new THREE.Mesh(
      new THREE.CylinderGeometry(0.028, 0.032, 0.24, 10),
      new THREE.MeshStandardMaterial({ color: 0x8f1414, roughness: 0.6 })
    );
    candle.position.set(cx, 0.99, -13.15);
    scene.add(candle);
  });

  addPickupItem('item_keycard', '电梯总控磁卡', 0, 0.91, -13.05, (g) => {
    const card = new THREE.Mesh(
      new THREE.BoxGeometry(0.18, 0.012, 0.115),
      new THREE.MeshStandardMaterial({
        color: 0x1e4d45,
        emissive: 0x168068,
        emissiveIntensity: 1.25,
        roughness: 0.25,
        metalness: 0.4,
      })
    );
    g.add(card);
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.182, 0.014, 0.025), mats.brass);
    stripe.position.z = -0.028;
    g.add(stripe);
    return card;
  });

  addNoteProp(
    'note_5',
    '绝密结案书：第七号值班员',
    `【1998年11月4日 · 封存卷宗 #07】\n\n如果你正读到这页纸，说明又一次轮回开始了。\n四号室里关着的不是普通病患，而是六年前拒绝撤离、在断电夜活活困死在电梯井里的前任夜班值班员。\n带上总控磁卡立刻冲回南侧电梯，输入 4 位应急密码——这一次，一定要活下去。`,
    0.45, 0.89, -13.08, -0.14
  );

  // =========================================================================
  // 6.5 电影级写实建筑微细节：混凝土顶梁与壁柱、消防栓箱、候诊长椅、血迹拖拽痕与散落病历
  // =========================================================================
  const beamMat = mats.makeCeilMat(4.2, 0.4);
  const pillarMat = mats.makeWallMat(0.35, false);
  // 主纵廊规律排列的混凝土结构横梁与两侧壁柱（强化手电筒纵深阴影！）
  [4.8, 1.8, -1.8, -5.0].forEach((bz) => {
    const beam = new THREE.Mesh(new THREE.BoxGeometry(4.0, 0.28, 0.28), beamMat);
    beam.position.set(0, WALL_H - 0.14, bz);
    beam.castShadow = true;
    scene.add(beam);
    [-1.88, 1.88].forEach((px) => {
      const pil = new THREE.Mesh(new THREE.BoxGeometry(0.18, WALL_H, 0.28), pillarMat);
      pil.position.set(px, WALL_H / 2, bz);
      pil.castShadow = true;
      pil.receiveShadow = true;
      scene.add(pil);
    });
  });

  // 红色铁皮消防栓壁箱（挂在主大厅东北墙 X=1.88, Z=6.8 与中横东廊）
  const addFireBox = (x, z, rotY) => {
    const fb = new THREE.Group();
    fb.position.set(x, 1.38, z);
    fb.rotation.y = rotY;
    const redMetal = new THREE.MeshStandardMaterial({ color: 0x7c1515, roughness: 0.48, metalness: 0.45 });
    fb.add(new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.72, 0.16), redMetal));
    const pane = new THREE.Mesh(new THREE.PlaneGeometry(0.38, 0.48), mats.glass);
    pane.position.z = 0.084;
    fb.add(pane);
    scene.add(fb);
  };
  addFireBox(2.95, 7.08, Math.PI);
  addFireBox(-1.86, 4.9, Math.PI / 2);

  // 老式医院墨绿铁艺候诊长椅（主大厅西侧与东侧）
  const addBench = (x, z, rotY) => {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = rotY;
    const seat = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.06, 0.46), mats.greenMetal);
    seat.position.y = 0.44;
    seat.castShadow = true;
    g.add(seat);
    const back = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.38, 0.05), mats.greenMetal);
    back.position.set(0, 0.68, -0.21);
    g.add(back);
    [-0.65, 0.65].forEach((lx) => {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.44, 0.42), mats.rustMetal);
      leg.position.set(lx, 0.22, 0);
      g.add(leg);
    });
    scene.add(g);
    const cw = Math.abs(Math.cos(rotY)) > 0.5 ? 1.55 : 0.48;
    const cd = Math.abs(Math.cos(rotY)) > 0.5 ? 0.48 : 1.55;
    addCollider(x - cw / 2, x + cw / 2, z - cd / 2, z + cd / 2);
  };
  addBench(-3.4, 11.2, Math.PI / 2);
  addBench(3.45, 11.0, -Math.PI / 2);

  // 主纵廊墙面中式警示牌「保 持 肃 静」
  const quietTex = createSignTexture('保 持 肃 静', 'KEEP SILENCE · 夜间严禁喧哗', '#1b2c25', '#d9dfd4', '#7a8f84');
  const quietSign = new THREE.Mesh(
    new THREE.PlaneGeometry(0.92, 0.34),
    new THREE.MeshStandardMaterial({ map: quietTex, roughness: 0.65 })
  );
  quietSign.position.set(1.86, 2.02, 3.3);
  quietSign.rotation.y = -Math.PI / 2;
  scene.add(quietSign);

  // 404 门前暗红干涸血迹拖拽痕（直接延伸入 404 门缝！）+ 潮湿镜面反光水洼
  const dragCanvas = document.createElement('canvas');
  dragCanvas.width = 128; dragCanvas.height = 512;
  const dCtx = dragCanvas.getContext('2d');
  const dGrad = dCtx.createLinearGradient(0, 0, 0, 512);
  dGrad.addColorStop(0, 'rgba(72, 6, 6, 0.88)');
  dGrad.addColorStop(0.65, 'rgba(60, 7, 7, 0.46)');
  dGrad.addColorStop(1, 'rgba(40, 5, 5, 0)');
  dCtx.fillStyle = dGrad;
  dCtx.fillRect(36, 0, 54, 490);
  dCtx.fillStyle = 'rgba(48, 4, 4, 0.65)';
  dCtx.fillRect(28, 12, 8, 340);
  dCtx.fillRect(88, 22, 7, 310);
  const dragTex = new THREE.CanvasTexture(dragCanvas);
  dragTex.colorSpace = THREE.SRGBColorSpace;
  const dragDecal = new THREE.Mesh(
    new THREE.PlaneGeometry(0.92, 3.6),
    new THREE.MeshStandardMaterial({ map: dragTex, transparent: true, roughness: 0.25, metalness: 0.12, depthWrite: false })
  );
  dragDecal.rotation.x = -Math.PI / 2;
  dragDecal.position.set(0.08, 0.006, -6.4);
  scene.add(dragDecal);

  // 走廊地面几片泛黄散落废纸（强化废弃事故现场感）
  const scrapMat = new THREE.MeshStandardMaterial({ color: 0xc5b893, roughness: 0.92 });
  [
    [-0.75, 4.1, 0.3], [0.85, 0.6, -0.5], [-0.4, -2.4, 0.9], [0.55, -5.8, -0.2],
    [-4.9, 2.5, 0.4], [-3.8, -2.9, -0.7], [4.2, 2.8, 1.1], [0.6, -9.8, 0.6],
  ].forEach(([sx, sz, srot]) => {
    const scrap = new THREE.Mesh(new THREE.PlaneGeometry(0.22, 0.3), scrapMat);
    scrap.rotation.x = -Math.PI / 2;
    scrap.rotation.z = srot;
    scrap.position.set(sx, 0.005, sz);
    scene.add(scrap);
  });

  // =========================================================================
  // 7. 恐怖实体 AI 导航路点图（覆盖主廊、双侧大环廊与门前枢纽）
  // =========================================================================
  const waypoints = [
    { id: 0, x: 0, z: 9.0, neighbors: [1, 12] },           // 主大厅中央
    { id: 1, x: 0, z: 4.5, neighbors: [0, 2] },            // 主纵廊南
    { id: 2, x: 0, z: 0.0, neighbors: [1, 3, 5, 8] },      // 中心十字路口
    { id: 3, x: 0, z: -6.6, neighbors: [2, 4, 7, 10] },    // 主纵廊北（404 门前）
    { id: 4, x: 0, z: -9.8, neighbors: [3] },              // 404 封存室内口
    // 东侧环路
    { id: 5, x: 4.7, z: 0.0, neighbors: [2, 6] },          // 中横东廊（403/405 门前）
    { id: 6, x: 8.7, z: 0.0, neighbors: [5, 7, 11] },      // 东纵副廊中
    { id: 7, x: 8.7, z: -6.6, neighbors: [6, 3] },         // 东北角
    { id: 11, x: 8.7, z: 8.4, neighbors: [6, 12] },        // 东南角
    { id: 12, x: 4.5, z: 8.4, neighbors: [11, 0] },        // 东南连廊口
    // 西侧环路
    { id: 8, x: -4.7, z: 0.0, neighbors: [2, 9] },         // 中横西廊（401/402 门前）
    { id: 9, x: -8.7, z: 0.0, neighbors: [8, 10, 13] },    // 西纵副廊中
    { id: 10, x: -8.7, z: -6.6, neighbors: [9, 3] },       // 西北角
    { id: 13, x: -8.7, z: 4.2, neighbors: [9] },           // 西副廊南端（值班室后门外）
  ];

  // 2D 碰撞检测：圆-AABB 推离（保证零穿墙、贴墙可丝滑滑动！）
  const resolveCollision = (pos, radius = 0.34) => {
    for (let iter = 0; iter < 2; iter++) {
      for (let i = 0; i < colliders.length; i++) {
        const c = colliders[i];
        if (!c.enabled) continue;
        const closestX = Math.max(c.minX, Math.min(pos.x, c.maxX));
        const closestZ = Math.max(c.minZ, Math.min(pos.z, c.maxZ));
        const dx = pos.x - closestX;
        const dz = pos.z - closestZ;
        const distSq = dx * dx + dz * dz;
        if (distSq < radius * radius) {
          if (distSq > 1e-6) {
            const dist = Math.sqrt(distSq);
            const push = radius - dist;
            pos.x += (dx / dist) * push;
            pos.z += (dz / dist) * push;
          } else {
            // 中心落入 AABB 内部时沿最近边推出
            const dl = Math.abs(pos.x - c.minX);
            const dr = Math.abs(c.maxX - pos.x);
            const dt = Math.abs(pos.z - c.minZ);
            const db = Math.abs(c.maxZ - pos.z);
            const m = Math.min(dl, dr, dt, db);
            if (m === dl) pos.x = c.minX - radius;
            else if (m === dr) pos.x = c.maxX + radius;
            else if (m === dt) pos.z = c.minZ - radius;
            else pos.z = c.maxZ + radius;
          }
        }
      }
    }
  };

  // 视线遮挡射线检测（判断实体是否真的隔着墙看不到玩家！）
  const hasLineOfSight = (p1, p2) => {
    const dx = p2.x - p1.x;
    const dz = p2.z - p1.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.2) return true;
    const steps = Math.ceil(dist / 0.32);
    for (let s = 1; s < steps; s++) {
      const t = s / steps;
      const sx = p1.x + dx * t;
      const sz = p1.z + dz * t;
      for (let i = 0; i < colliders.length; i++) {
        const c = colliders[i];
        if (!c.enabled) continue;
        if (sx >= c.minX && sx <= c.maxX && sz >= c.minZ && sz <= c.maxZ) {
          return false;
        }
      }
    }
    return true;
  };

  // 每帧更新动态灯光、门扇平滑旋转、铁柜门动画、挂钟与 CRT 监控屏
  let crtAccum = 0;
  const update = (dt, time, state) => {
    // 门扇平滑开合
    doors.forEach((d) => {
      const diff = d.targetAngle - d.angle;
      if (Math.abs(diff) > 0.002) {
        d.angle += diff * Math.min(1, dt * 6.5);
        d.pivot.rotation.y = d.angle;
      }
    });

    // 铁皮柜门平滑开合
    lockers.forEach((lk) => {
      const diff = lk.targetAngle - lk.doorAngle;
      if (Math.abs(diff) > 0.002) {
        lk.doorAngle += diff * Math.min(1, dt * 7.5);
        lk.doorPivot.rotation.y = lk.doorAngle;
      }
    });

    // 电梯双门平滑滑开
    const elevTarget = elevatorState.isOpen ? 1 : 0;
    if (Math.abs(elevTarget - elevatorState.openProgress) > 0.002) {
      elevatorState.openProgress += (elevTarget - elevatorState.openProgress) * Math.min(1, dt * 2.2);
      elevLeft.position.x = -0.67 - elevatorState.openProgress * 1.15;
      elevRight.position.x = 0.67 + elevatorState.openProgress * 1.15;
    }

    // 挂钟秒针（红警状态下倒转加速，极致诡异细节！）
    secPivot.rotation.z = state.alertMode ? time * 3.8 : -Math.floor(time) * (Math.PI / 30);

    // 荧光灯故障闪烁与红警血色切换
    let flickerBoost = false;
    const redPulse = 0.35 + 0.65 * Math.pow(0.5 + 0.5 * Math.sin(time * 5.4), 2);
    for (let i = 0; i < flickers.length; i++) {
      const f = flickers[i];
      if (f.broken) {
        f.light.intensity = 0;
        f.tubeMat.emissiveIntensity = 0.02;
        if (f.haloMat) f.haloMat.opacity = 0;
        continue;
      }
      if (state.alertMode) {
        f.light.color.setHex(0xff1e18);
        f.tubeMat.emissive.setHex(0xff1e18);
        if (f.haloMat) f.haloMat.color.setHex(0xff1e18);
        const p = (i % 2 === 0 ? redPulse : 1.15 - redPulse * 0.8);
        f.light.intensity = (state.lowFlash ? 11.5 : 19.0 * p);
        f.tubeMat.emissiveIntensity = state.lowFlash ? 1.2 : 2.2 * p;
        if (f.haloMat) f.haloMat.opacity = state.lowFlash ? 0.26 : 0.36 * p;
      } else {
        f.light.color.copy(f.baseColor);
        f.tubeMat.emissive.copy(f.baseColor);
        if (f.haloMat) f.haloMat.color.copy(f.baseColor);
        let mult = 1.0;
        if (f.flickerMode === 'faulty' && !state.lowFlash) {
          const wave = Math.sin(time * 17 + f.phase) * Math.sin(time * 43 + f.phase * 2.1);
          if (wave > 0.72) {
            mult = 0.14;
            flickerBoost = true;
          } else if (wave < -0.82) {
            mult = 1.28;
          }
        }
        const base = state.powerRestored ? f.powerBoostIntensity : f.baseIntensity;
        f.light.intensity = base * mult;
        f.tubeMat.emissiveIntensity = (0.45 + (base / 10) * 0.95) * mult;
        if (f.haloMat) f.haloMat.opacity = Math.min(0.38, 0.16 + (base / 10) * 0.12) * mult;
      }
    }

    // 动态光源池调度：每帧挑选离相机最近的 6 个有效虚拟光源分配给真实 PointLight 槽位
    const camPos = state.camPos || { x: 0, y: 1.6, z: 4 };
    const scored = [];
    for (let i = 0; i < virtualLights.length; i++) {
      const vl = virtualLights[i];
      if (vl.intensity <= 0.01) continue;
      const dx = vl.pos.x - camPos.x;
      const dz = vl.pos.z - camPos.z;
      const dist = Math.hypot(dx, dz);
      scored.push({ vl, score: dist - (vl.priority || 0) * 1.4 });
    }
    scored.sort((a, b) => a.score - b.score);
    for (let i = 0; i < LIGHT_POOL_SIZE; i++) {
      const pl = lightPool[i];
      if (i < scored.length) {
        const vl = scored[i].vl;
        pl.position.copy(vl.pos);
        pl.color.copy(vl.color);
        pl.intensity = vl.intensity;
        pl.distance = vl.distance;
        pl.decay = vl.decay;
      } else {
        pl.intensity = 0;
      }
    }

    // CRT 监控屏 12fps 刷新，兼顾写实与零性能负担
    crtAccum += dt;
    if (crtAccum > 0.085) {
      crtAccum = 0;
      crtController.update(time, state.alertMode, state.entityDist < 10);
    }

    animatedProps.forEach((fn) => fn(time));
    return { flickerBoost };
  };

  return {
    colliders,
    interactables,
    doors,
    lockers,
    flickers,
    waypoints,
    wheelchair,
    phoneState,
    powerPanelState,
    elevatorState,
    resolveCollision,
    hasLineOfSight,
    update,
  };
}
