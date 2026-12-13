import * as THREE from 'three';
import { createEntityFaceTexture, createEntityRobeTexture } from './textures.js';

// 恐怖实体「四号旧影（Subject 04）」：
// 2.25m 畸长比例 + 惨白裂纹瓷面 + 垂落黑发 + 染血病号袍 + 拖行金属输液杆
// AI 状态机：dormant / apparition / patrol / investigate / chase / stunned / frenzy
export class HorrorEntity {
  constructor(scene, level, mats) {
    this.scene = scene;
    this.level = level;

    this.group = new THREE.Group();
    this.pos = new THREE.Vector3(0, 0, -11.6);
    this.group.position.copy(this.pos);
    this.yaw = 0;

    // 构建写实且极度压迫的 3D 畸形实体模型
    this._buildModel(mats);
    scene.add(this.group);

    // 状态机参数
    this.state = 'dormant';
    this.active = false;
    this.visible = false;
    this.group.visible = false;

    this.path = [];
    this.pathIdx = 0;
    this.targetPos = new THREE.Vector3();
    this.lastSeenPos = new THREE.Vector3();

    this.stunTimer = 0;
    this.loseSightTimer = 0;
    this.waitTimer = 0;
    this.apparitionTimer = 0;
    this.isMoving = false;
    this.walkPhase = 0;
    this.spottedCount = 0;
    this.hasSpottedCurrentChase = false;
    this.chaseAlertCooldown = 0;
  }

  _buildModel(mats) {
    const faceTex = createEntityFaceTexture();
    const robeTex = createEntityRobeTexture();
    const robeMat = new THREE.MeshStandardMaterial({
      map: robeTex,
      roughness: 0.94,
      metalness: 0.03,
    });
    const darkClothMat = new THREE.MeshStandardMaterial({
      color: 0x26211e,
      roughness: 0.96,
      metalness: 0.02,
    });
    const skinMat = new THREE.MeshStandardMaterial({
      color: 0x8e8b80,
      roughness: 0.78,
      metalness: 0.04,
    });
    const hairMat = new THREE.MeshStandardMaterial({
      color: 0x0b0a0c,
      roughness: 0.96,
      metalness: 0.04,
    });

    this.bodyPivot = new THREE.Group();
    this.group.add(this.bodyPivot);

    // 瘦长佝偻病号长袍（带程序化褶皱血污纹理，无生硬几何色块！）
    const skirt = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.34, 1.24, 18), robeMat);
    skirt.position.y = 0.62;
    skirt.castShadow = true;
    this.bodyPivot.add(skirt);

    // 袍底阴影内衬与暗色双足
    const underShadow = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.25, 0.4, 12), darkClothMat);
    underShadow.position.y = 0.2;
    this.bodyPivot.add(underShadow);

    // 佝偻消瘦躯干
    this.torso = new THREE.Group();
    this.torso.position.y = 1.22;
    this.bodyPivot.add(this.torso);

    const chest = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.145, 0.66, 16), robeMat);
    chest.scale.set(1.12, 1, 0.78);
    chest.position.y = 0.31;
    chest.rotation.x = 0.14;
    chest.castShadow = true;
    this.torso.add(chest);

    // 破旧披肩领口与圆润自然肩部轮廓（彻底消除方正积木感！）
    const shoulderCap = new THREE.Mesh(new THREE.SphereGeometry(0.22, 14, 12), robeMat);
    shoulderCap.scale.set(1.22, 0.52, 0.78);
    shoulderCap.position.set(0, 0.61, 0.03);
    this.torso.add(shoulderCap);

    // 头部组（可诡异抽搐倾斜凝视玩家，正面惨白裂纹面具完全清晰露出！）
    this.headGroup = new THREE.Group();
    this.headGroup.position.set(0, 0.69, 0.09);
    this.torso.add(this.headGroup);

    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.062, 0.18, 10), skinMat);
    neck.position.y = 0.05;
    this.headGroup.add(neck);

    const faceMat = new THREE.MeshStandardMaterial({
      map: faceTex,
      roughness: 0.48,
      metalness: 0.05,
    });
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.165, 22, 20), faceMat);
    head.scale.set(0.82, 1.15, 0.90);
    head.position.y = 0.23;
    // SphereGeometry u=0.5 在 +X，绕 Y 旋转 -PI/2 使其正面精准朝 +Z！
    head.rotation.y = -Math.PI / 2;
    head.castShadow = true;
    this.headGroup.add(head);

    // 漆黑深陷眼眶立体微光（手电关闭的黑暗中也令人脊背发凉）
    const eyeGlowMat = new THREE.MeshBasicMaterial({ color: 0xffe8e0 });
    [-0.046, 0.046].forEach(ex => {
      const glint = new THREE.Mesh(new THREE.SphereGeometry(0.008, 6, 6), eyeGlowMat);
      glint.position.set(ex, 0.25, 0.146);
      this.headGroup.add(glint);
    });

    // 仅包裹头顶、后脑与两颊外侧的凌乱黑发（严格避开正面 +Z 脸部区域！）
    const crownHair = new THREE.Mesh(new THREE.SphereGeometry(0.172, 14, 12, 0, Math.PI * 2, 0, Math.PI * 0.46), hairMat);
    crownHair.scale.set(0.86, 1.13, 0.94);
    crownHair.position.set(0, 0.255, -0.015);
    this.headGroup.add(crownHair);

    // 14 束自然垂落于两颊边缘与后背的黑发（z 全部位于 <= 0.04，绝不挡眼挡脸！）
    for (let i = 0; i < 14; i++) {
      // 角度覆盖后半圆与两鬓：从 +15° 绕过背面到 +165°（x = cos, z = -sin < 0）
      const ang = (0.06 + (i / 13) * 0.88) * Math.PI;
      const hx = Math.cos(ang) * 0.142;
      const hz = -Math.sin(ang) * 0.145 + 0.015;
      const len = 0.36 + (i % 3) * 0.11;
      const strand = new THREE.Mesh(new THREE.ConeGeometry(0.022, len, 6), hairMat);
      strand.rotation.x = Math.PI; // 尖端朝下自然垂落
      strand.position.set(hx, 0.28 - len * 0.5, hz);
      strand.rotation.z = (hx > 0 ? -1 : 1) * 0.09;
      this.headGroup.add(strand);
    }

    // 自然弯曲肩肘关节的瘦长畸形双臂
    const buildArm = (side) => {
      const armPivot = new THREE.Group();
      armPivot.position.set(side * 0.23, 0.58, 0.03);

      const shoulderJoint = new THREE.Mesh(new THREE.SphereGeometry(0.056, 10, 10), robeMat);
      armPivot.add(shoulderJoint);

      const upper = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.036, 0.48, 10), robeMat);
      upper.position.set(side * 0.02, -0.24, 0.01);
      upper.rotation.z = side * 0.08;
      armPivot.add(upper);

      const elbow = new THREE.Mesh(new THREE.SphereGeometry(0.036, 8, 8), skinMat);
      elbow.position.set(side * 0.04, -0.48, 0.02);
      armPivot.add(elbow);

      const fore = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.022, 0.50, 10), skinMat);
      fore.position.set(side * 0.03, -0.71, 0.11);
      fore.rotation.x = -0.34;
      armPivot.add(fore);

      const hand = new THREE.Mesh(new THREE.SphereGeometry(0.028, 8, 8), skinMat);
      hand.scale.set(0.8, 1.1, 0.6);
      hand.position.set(side * 0.03, -0.95, 0.20);
      armPivot.add(hand);

      // 细长枯槁手指
      for (let f = -1; f <= 1; f++) {
        const finger = new THREE.Mesh(new THREE.ConeGeometry(0.007, 0.14, 5), skinMat);
        finger.rotation.x = Math.PI - 0.35;
        finger.position.set(side * 0.03 + f * 0.018, -1.03, 0.23);
        armPivot.add(finger);
      }
      this.torso.add(armPivot);
      return armPivot;
    };

    this.leftArm = buildArm(-1);
    this.rightArm = buildArm(1);

    // 右手拖行的锈迹金属输液杆（挂钩+斜拖长杆）
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.017, 1.78, 8), mats.rustMetal);
    pole.position.set(0.05, -0.96, -0.32);
    pole.rotation.x = 1.06;
    this.rightArm.add(pole);

    // 实体自带极其微弱的幽暗红光晕 Sprite，在阴影中隐约透出诡异轮廓且零 PointLight 开销
    const auraSprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: mats.softParticleTex,
        color: 0x701010,
        transparent: true,
        opacity: 0.22,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    auraSprite.scale.set(1.3, 1.7, 1);
    auraSprite.position.set(0, 1.55, 0.12);
    this.group.add(auraSprite);
  }

  // 触发剧情闪现恐吓（例如第二幕玩家第一次走近走廊中央时，在 404 门前现身一秒随即消失）
  triggerApparition(x, z, lookAtPos, duration = 1.45) {
    if (this.active) return;
    this.state = 'apparition';
    this.pos.set(x, 0, z);
    this.group.position.copy(this.pos);
    this.yaw = Math.atan2(lookAtPos.x - x, lookAtPos.z - z);
    this.group.rotation.y = this.yaw;
    this.group.visible = true;
    this.visible = true;
    this.apparitionTimer = duration;
  }

  // 激活正式巡逻（合上 403 电闸后觉醒！）
  activatePatrol(spawnX = 0, spawnZ = -6.6) {
    this.active = true;
    this.visible = true;
    this.group.visible = true;
    this.state = 'patrol';
    this.pos.set(spawnX, 0, spawnZ);
    this.group.position.copy(this.pos);
    this.path = [];
    this.waitTimer = 0.8;
    this._pickNextPatrolWaypoint();
  }

  // 触发最终红警狂暴追猎（拿走 404 总控磁卡后！）
  enterFrenzy(spawnX, spawnZ) {
    this.active = true;
    this.visible = true;
    this.group.visible = true;
    this.state = 'frenzy';
    if (typeof spawnX === 'number' && typeof spawnZ === 'number') {
      this.pos.set(spawnX, 0, spawnZ);
      this.group.position.copy(this.pos);
    }
    this.path = [];
    this.stunTimer = 0;
  }

  // 接受玩家发出的声音（跑步、开关门、合闸），进入调查态
  hearNoise(noisePos, strength = 1.0) {
    if (!this.active || this.state === 'stunned' || this.state === 'frenzy') return;
    const dist = this.pos.distanceTo(noisePos);
    if (dist > 15 * strength) return;
    if (this.state !== 'chase') {
      this.state = 'investigate';
      this.lastSeenPos.copy(noisePos);
      this._planPathTo(noisePos);
    }
  }

  // 玩家使用手电强光爆闪命中实体！将其震慑硬直 4.2 秒！
  applyFlashStun(playerPos, playerForward) {
    if (!this.active || !this.visible) return false;
    const toEnt = new THREE.Vector3().subVectors(this.pos, playerPos);
    toEnt.y = 0;
    const dist = toEnt.length();
    if (dist > 11.5) return false;
    toEnt.normalize();
    const fwd2D = new THREE.Vector3(playerForward.x, 0, playerForward.z).normalize();
    if (toEnt.dot(fwd2D) < 0.42) return false;
    if (!this.level.hasLineOfSight(playerPos, this.pos)) return false;

    this.state = 'stunned';
    this.stunTimer = 4.2;
    this.isMoving = false;
    return true;
  }

  // 查找离某点最近的导航路点
  _nearestWaypoint(pos) {
    const wps = this.level.waypoints;
    let best = wps[0];
    let bestD = Infinity;
    for (let i = 0; i < wps.length; i++) {
      const d = Math.hypot(wps[i].x - pos.x, wps[i].z - pos.z);
      if (d < bestD) {
        bestD = d;
        best = wps[i];
      }
    }
    return best;
  }

  // BFS 计算从当前实体位置到目标位置的无穿墙走廊路径
  _planPathTo(goalPos) {
    const wps = this.level.waypoints;
    const wpById = new Map(wps.map(w => [w.id, w]));
    const start = this._nearestWaypoint(this.pos);
    const end = this._nearestWaypoint(goalPos);

    if (start.id === end.id) {
      this.path = [new THREE.Vector3(goalPos.x, 0, goalPos.z)];
      this.pathIdx = 0;
      return;
    }

    const queue = [start.id];
    const prev = new Map([[start.id, null]]);
    while (queue.length > 0) {
      const cur = queue.shift();
      if (cur === end.id) break;
      const node = wpById.get(cur);
      if (!node) continue;
      for (const nb of node.neighbors) {
        if (!prev.has(nb)) {
          prev.set(nb, cur);
          queue.push(nb);
        }
      }
    }

    const ids = [];
    let c = end.id;
    while (c !== null && c !== undefined) {
      ids.unshift(c);
      c = prev.get(c);
    }

    this.path = ids.map(id => {
      const w = wpById.get(id);
      return new THREE.Vector3(w.x, 0, w.z);
    });
    // 若最后节点离目标很近且无墙遮挡，直接追加终点
    if (this.path.length > 0 && this.level.hasLineOfSight(this.path[this.path.length - 1], goalPos)) {
      this.path.push(new THREE.Vector3(goalPos.x, 0, goalPos.z));
    }
    this.pathIdx = 0;
  }

  _pickNextPatrolWaypoint() {
    // 避开 404 内部点 (id=4)，主要在走廊环路巡逻
    const candidates = this.level.waypoints.filter(w => w.id !== 4);
    const choice = candidates[Math.floor(Math.random() * candidates.length)];
    this._planPathTo(new THREE.Vector3(choice.x, 0, choice.z));
  }

  // 每帧更新 AI 决策、移动、肢体动画，返回 { caught, spottedNow, dist, pan, fear }
  update(dt, time, playerInfo) {
    const result = {
      caught: false,
      spottedNow: false,
      dist: 99,
      pan: 0,
      fear: 0,
      moving: false,
    };

    // 剧情闪现态
    if (this.state === 'apparition') {
      this.apparitionTimer -= dt;
      this.headGroup.rotation.z = Math.sin(time * 18) * 0.25 + 0.35;
      if (this.apparitionTimer <= 0) {
        this.state = 'dormant';
        this.group.visible = false;
        this.visible = false;
      }
      const d = this.pos.distanceTo(playerInfo.pos);
      result.dist = d;
      result.fear = Math.max(0, 1 - d / 16) * 0.7;
      return result;
    }

    if (!this.active) return result;

    if (this.chaseAlertCooldown > 0) this.chaseAlertCooldown -= dt;

    const toPlayer = new THREE.Vector3().subVectors(playerInfo.pos, this.pos);
    toPlayer.y = 0;
    const dist = toPlayer.length();
    result.dist = dist;

    // 计算立体声声像（实体在玩家左侧为负、右侧为正）
    const rel = new THREE.Vector3().subVectors(this.pos, playerInfo.pos);
    rel.y = 0;
    if (rel.lengthSq() > 0.01) {
      rel.normalize();
      result.pan = rel.dot(playerInfo.right);
    }

    // 1. 强光致盲硬直态
    if (this.state === 'stunned') {
      this.stunTimer -= dt;
      this.isMoving = false;
      // 痛苦抱头颤抖动画
      this.leftArm.rotation.x = -2.2 + Math.sin(time * 24) * 0.14;
      this.rightArm.rotation.x = -1.7 + Math.cos(time * 22) * 0.12;
      this.headGroup.rotation.z = Math.sin(time * 32) * 0.38;
      this.torso.rotation.x = -0.18;
      if (this.stunTimer <= 0) {
        this.state = playerInfo.alertMode ? 'frenzy' : 'investigate';
        this._planPathTo(playerInfo.pos);
      }
      result.fear = Math.max(0, 1 - dist / 12) * 0.55;
      return result;
    }

    // 2. 感知检测（视觉 + 听觉 + 手电灯光吸引 + 铁柜躲藏豁免！）
    const los = this.level.hasLineOfSight(this.pos, playerInfo.pos);
    let canSeePlayer = false;
    if (!playerInfo.isHiding && !playerInfo.inSafeElevator) {
      const detectRange = playerInfo.flashlightOn ? 14.5 : (playerInfo.isCrouching ? 5.2 : 8.5);
      if (dist < detectRange && los) {
        // 视锥内（或距离小于 3.5m 直接背后察觉）
        const entFwd = new THREE.Vector3(Math.sin(this.yaw), 0, Math.cos(this.yaw));
        const dirToP = toPlayer.clone().normalize();
        if (dist < 3.5 || entFwd.dot(dirToP) > 0.18) {
          canSeePlayer = true;
        }
      }
      // 玩家在附近奔跑直接暴露
      if (playerInfo.isRunning && dist < 10.5) {
        this.hearNoise(playerInfo.pos, 1.2);
      }
    } else if (playerInfo.isHiding && playerInfo.sawHide) {
      // 当着实体面躲进铁柜，依然会被拽出来！
      canSeePlayer = dist < 10;
    }

    // 状态转移
    if (this.state === 'frenzy') {
      // 血色狂暴态：只要没躲在柜子里，始终知道大致方向并全速追击
      if (playerInfo.isHiding && !playerInfo.sawHide) {
        // 躲进柜子仍有一线生机！实体会在周围徘徊片刻
        if (this.path.length === 0 || this.pathIdx >= this.path.length) {
          this._pickNextPatrolWaypoint();
        }
      } else if (los && dist < 12) {
        this.path = [new THREE.Vector3(playerInfo.pos.x, 0, playerInfo.pos.z)];
        this.pathIdx = 0;
      } else if (this.path.length === 0 || this.pathIdx >= this.path.length || Math.random() < dt * 1.1) {
        this._planPathTo(playerInfo.pos);
      }
    } else if (canSeePlayer) {
      if (this.state !== 'chase' && this.chaseAlertCooldown <= 0) {
        result.spottedNow = true;
        this.spottedCount++;
        this.chaseAlertCooldown = 6.0;
      }
      this.state = 'chase';
      this.loseSightTimer = 4.0;
      this.lastSeenPos.copy(playerInfo.pos);
      if (los) {
        this.path = [new THREE.Vector3(playerInfo.pos.x, 0, playerInfo.pos.z)];
        this.pathIdx = 0;
      } else {
        this._planPathTo(this.lastSeenPos);
      }
    } else if (this.state === 'chase') {
      this.loseSightTimer -= dt;
      if (this.loseSightTimer <= 0 || playerInfo.isHiding) {
        this.state = 'investigate';
        this._planPathTo(this.lastSeenPos);
      }
    }

    // 3. 按路径移动（巡逻慢而压迫，追猎紧逼但留给玩家奔跑和绕柱活路！）
    let speed = 1.65;
    if (this.state === 'investigate') speed = 2.15;
    if (this.state === 'chase') speed = 3.15;
    if (this.state === 'frenzy') speed = 3.55; // 玩家冲刺速度为 4.8，保证刺激追逐且完全可逃脱！

    if (this.waitTimer > 0 && this.state === 'patrol') {
      this.waitTimer -= dt;
      this.isMoving = false;
    } else if (this.path.length > 0 && this.pathIdx < this.path.length) {
      const wp = this.path[this.pathIdx];
      const dx = wp.x - this.pos.x;
      const dz = wp.z - this.pos.z;
      const dWp = Math.hypot(dx, dz);

      if (dWp < 0.35) {
        this.pathIdx++;
        if (this.pathIdx >= this.path.length) {
          if (this.state === 'investigate') {
            this.state = 'patrol';
            this.waitTimer = 1.6;
          } else if (this.state === 'patrol') {
            this.waitTimer = 1.2 + Math.random() * 1.4;
          }
          if (this.state === 'patrol') this._pickNextPatrolWaypoint();
        }
      } else {
        const vx = (dx / dWp) * speed;
        const vz = (dz / dWp) * speed;
        this.pos.x += vx * dt;
        this.pos.z += vz * dt;
        // 实体对闭合的常规木门有一定自动穿行/撞开能力（但不会穿外墙）
        this.level.resolveCollision(this.pos, 0.34);

        const desiredYaw = Math.atan2(dx, dz);
        let diff = desiredYaw - this.yaw;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        this.yaw += diff * Math.min(1, dt * 6.5);
        this.isMoving = true;
      }
    } else if (this.state === 'patrol') {
      this._pickNextPatrolWaypoint();
    }

    this.group.position.copy(this.pos);
    this.group.rotation.y = this.yaw;
    result.moving = this.isMoving;

    // 4. 诡异畸形肢体与头部抽搐动画
    if (this.isMoving) {
      this.walkPhase += dt * speed * 3.1;
      const limp = Math.sin(this.walkPhase);
      this.bodyPivot.position.y = Math.abs(limp) * 0.065;
      this.bodyPivot.rotation.z = limp * 0.075; // 诡异跛行倾斜
      this.leftArm.rotation.x = -0.18 + Math.sin(this.walkPhase) * 0.38;
      this.rightArm.rotation.x = 0.25 + Math.sin(this.walkPhase + 0.4) * 0.14; // 右手一直后拖金属杆
      this.torso.rotation.x = this.state === 'chase' || this.state === 'frenzy' ? 0.26 : 0.12;
    } else {
      this.bodyPivot.position.y = Math.sin(time * 2.1) * 0.02;
      this.bodyPivot.rotation.z *= 0.9;
      this.leftArm.rotation.x = Math.sin(time * 1.7) * 0.08;
      this.rightArm.rotation.x = 0.22;
    }
    // 头部偶发剧烈诡异抽搐（经典恐怖片恐怖谷效应！）
    const twitch = Math.sin(time * 11) * Math.sin(time * 29) > 0.86 ? (Math.random() - 0.5) * 0.55 : 0;
    this.headGroup.rotation.z = 0.22 * Math.sin(time * 1.9) + twitch;
    this.headGroup.rotation.x = (this.state === 'chase' || this.state === 'frenzy') ? -0.18 : 0.05;

    // 5. 恐惧值与抓捕判定
    const maxFearDist = (this.state === 'chase' || this.state === 'frenzy') ? 16 : 11;
    let fear = Math.max(0, 1 - dist / maxFearDist);
    if (this.state === 'chase' || this.state === 'frenzy') fear = Math.min(1, fear * 1.25 + 0.15);
    if (playerInfo.isHiding) fear *= 0.85;
    result.fear = fear;

    const catchRadius = playerInfo.isHiding ? (playerInfo.sawHide ? 1.35 : 0) : 1.02;
    if (catchRadius > 0 && dist < catchRadius && !playerInfo.inSafeElevator) {
      result.caught = true;
    }

    return result;
  }
}
