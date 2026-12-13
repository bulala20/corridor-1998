import * as THREE from 'three';
import { buildMaterialLibrary } from './textures.js';
import { HorrorAudioEngine } from './audio.js';
import { buildLevel } from './level.js';
import { HorrorEntity } from './entity.js';
import { HorrorPostFX } from './postfx.js';

const CODE_POOL = ['4719', '4083', '1947', '7409', '8340'];

export class CorridorHorrorGame {
  constructor() {
    this.canvas = document.getElementById('game-canvas');
    this.audio = new HorrorAudioEngine();

    // 渲染器（在线性 HDR 空间输出至 PostFX RenderTarget，由后处理统一执行 ACES 与 sRGB 编码）
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    // 场景与深邃潮湿雾效（兼顾纵深诡异感与建筑材质清晰辨识度）
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x050909);
    this.scene.fog = new THREE.FogExp2(0x060b0a, 0.044);

    this.camera = new THREE.PerspectiveCamera(68, window.innerWidth / window.innerHeight, 0.06, 48);
    this.scene.add(this.camera);

    // 适度冷青环境底光，保留恐怖暗影深度同时看清壁柱、墙裙与水磨石反光
    this.hemiLight = new THREE.HemisphereLight(0x325049, 0x0e1312, 0.48);
    this.scene.add(this.hemiLight);

    this.postFX = new HorrorPostFX(this.renderer);

    // 生成程序化 PBR 材质、密码与整座地下建筑
    this.elevatorCode = CODE_POOL[Math.floor(Math.random() * CODE_POOL.length)];
    this.mats = buildMaterialLibrary();
    this.level = buildLevel(this.scene, this.mats, this.elevatorCode);
    this.entity = new HorrorEntity(this.scene, this.level, this.mats);

    // 空气浮尘粒子与第一人称手持金属手电筒（含体积光束）
    this._buildDustMotes();
    this._buildFlashlightViewmodel();

    // 游戏主状态机：'title' | 'playing' | 'modal' | 'paused' | 'dying' | 'dead' | 'escaping' | 'ending'
    this.mode = 'title';
    this.clock = new THREE.Clock();
    this.elapsed = 0;
    this.playTime = 0;

    // 玩家物理与视角状态
    this.player = {
      pos: new THREE.Vector3(-7.6, 1.62, 10.15),
      yaw: 0.15,        // 朝向 -Z 偏西（刚好看向值班室办公桌与红色电话！）
      pitch: -0.06,
      eyeHeight: 1.62,
      stamina: 100,
      isCrouching: false,
      isRunning: false,
      bobPhase: 0,
      stepAccum: 0,
      hasFlashlight: false,
      flashlightOn: false,
      battery: 100,
      flashCooldown: 0,
      flashBlastVisual: 0,
      hidingLocker: null,
      sawHide: false,
      inSafeElevator: false,
    };

    // 剧情与背包进度
    this.story = {
      phoneAnswered: false,
      powerRestored: false,
      alertMode: false,
      corridorScareDone: false,
      wheelchairMoved: false,
      inventory: new Set(),       // 'fuse' | 'key402' | 'key404' | 'keycard'
      notes: new Map(),           // id -> { title, body }
      clues: { firstTwo: null, lastTwo: null },
      objective: '接听值班室桌上响铃的红色电话，并拾取手电筒',
      checkpoint: {
        pos: new THREE.Vector3(-7.6, 1.62, 10.15),
        yaw: 0.15,
        entitySpawn: new THREE.Vector3(0, 0, -6.6),
      },
    };

    // 视觉/音频后处理参数
    this.fxState = {
      fear: 0,
      glitch: 0,
      shake: 0,
      fade: 0,
      fadeColor: 0x000000,
      vhsMode: 0.52,
      lowFlash: false,
      sensitivity: 1.0,
    };

    // 死亡/逃生过场计时
    this.deathTimer = 0;
    this.escapeTimer = 0;
    this.subtitleTimer = 0;
    this.toastTimer = 0;
    this.focusedTarget = null;
    this.activeModal = null; // 'note' | 'keypad' | 'journal'
    this.keypadInput = '';

    // 输入状态
    this.keys = new Set();
    this.isPointerLocked = false;
    this.mouseDragging = false;
    this.lastMouseX = 0;
    this.lastMouseY = 0;
    this.swayX = 0;
    this.swayY = 0;

    this._bindUI();
    this._bindEvents();
    this._updateHUD();
    this._animate();
  }

  // =========================================================================
  // 空气浮尘粒子 & 第一人称手电筒视口模型（带体积感雾光锥）
  // =========================================================================
  _buildDustMotes() {
    const count = 340;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 20;
      positions[i * 3 + 1] = 0.25 + Math.random() * 3.0;
      positions[i * 3 + 2] = -14 + Math.random() * 26.5;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.dustPoints = new THREE.Points(
      geo,
      new THREE.PointsMaterial({
        map: this.mats.softParticleTex,
        color: 0xcfe2dc,
        size: 0.055,
        transparent: true,
        opacity: 0.32,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    this.scene.add(this.dustPoints);
  }

  _buildFlashlightViewmodel() {
    // 主聚光灯（适配新版 Three.js 物理单位，真实强光暖白手电，投射柔和阴影）
    this.spotMain = new THREE.SpotLight(0xfff1d6, 0, 28, 0.48, 0.65, 1.35);
    this.spotMain.castShadow = true;
    this.spotMain.shadow.mapSize.set(1024, 1024);
    this.spotMain.shadow.camera.near = 0.15;
    this.spotMain.shadow.camera.far = 26;
    this.spotMain.shadow.bias = -0.0005;
    this.spotMain.position.set(0.18, -0.14, -0.1);
    this.spotTarget = new THREE.Object3D();
    this.spotTarget.position.set(0, 0, -6);
    this.camera.add(this.spotMain);
    this.camera.add(this.spotTarget);
    this.spotMain.target = this.spotTarget;

    // 副宽角散射光（模拟反光杯泛光，兼任强光爆闪瞬间泛光）
    this.spotFill = new THREE.SpotLight(0xdcece4, 0, 15, 0.92, 0.95, 1.45);
    this.spotFill.position.set(0.16, -0.12, -0.05);
    this.spotFill.target = this.spotTarget;
    this.camera.add(this.spotFill);

    // 精细手持滚花金属手电筒 3D 视口模型（挂在相机右下方）
    this.viewmodel = new THREE.Group();
    this.viewmodel.position.set(0.24, -0.23, -0.38);
    this.viewmodel.visible = false;

    const tube = new THREE.Mesh(
      new THREE.CylinderGeometry(0.022, 0.02, 0.24, 14),
      new THREE.MeshStandardMaterial({ color: 0x1b1e1d, roughness: 0.48, metalness: 0.78 })
    );
    tube.rotation.x = Math.PI / 2;
    this.viewmodel.add(tube);

    const head = new THREE.Mesh(
      new THREE.CylinderGeometry(0.035, 0.024, 0.065, 14),
      new THREE.MeshStandardMaterial({ color: 0x2a2f2d, roughness: 0.35, metalness: 0.85 })
    );
    head.rotation.x = Math.PI / 2;
    head.position.z = -0.14;
    this.viewmodel.add(head);

    this.lensMat = new THREE.MeshBasicMaterial({ color: 0x222222 });
    const lens = new THREE.Mesh(new THREE.CircleGeometry(0.031, 14), this.lensMat);
    lens.position.z = -0.173;
    lens.rotation.y = Math.PI;
    this.viewmodel.add(lens);

    // 自研菲涅尔柔边丁达尔体积光束 Shader（边缘如空气雾气柔和消散，绝无几何硬边！）
    const coneGeo = new THREE.ConeGeometry(0.68, 3.8, 24, 1, true);
    coneGeo.translate(0, -1.9, 0);
    coneGeo.rotateX(Math.PI / 2);
    this.volConeMat = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(0xfff1d4) },
        uOpacity: { value: 0.0 },
      },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        varying vec3 vNormalV;
        varying vec3 vViewDir;
        void main() {
          vUv = uv;
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          vNormalV = normalize(normalMatrix * normal);
          vViewDir = normalize(-mvPos.xyz);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        uniform float uOpacity;
        varying vec2 vUv;
        varying vec3 vNormalV;
        varying vec3 vViewDir;
        void main() {
          float fresnel = pow(abs(dot(normalize(vNormalV), normalize(vViewDir))), 2.4);
          float axial = smoothstep(0.0, 0.35, vUv.y) * smoothstep(1.0, 0.12, vUv.y);
          float alpha = fresnel * axial * uOpacity;
          gl_FragColor = vec4(uColor, alpha);
        }
      `,
    });
    const volCone = new THREE.Mesh(coneGeo, this.volConeMat);
    volCone.position.z = -0.18;
    this.viewmodel.add(volCone);

    this.camera.add(this.viewmodel);
  }

  // =========================================================================
  // UI 绑定与事件系统
  // =========================================================================
  _bindUI() {
    this.ui = {
      titleScreen: document.getElementById('title-screen'),
      startBtn: document.getElementById('btn-start'),
      hud: document.getElementById('hud'),
      recTime: document.getElementById('rec-time'),
      objectiveText: document.getElementById('objective-text'),
      roomBadge: document.getElementById('room-badge'),
      crosshair: document.getElementById('crosshair'),
      promptBox: document.getElementById('interact-prompt'),
      subtitleBox: document.getElementById('subtitle-box'),
      toastBox: document.getElementById('toast-box'),
      batteryBar: document.getElementById('battery-bar'),
      staminaBar: document.getElementById('stamina-bar'),
      blastStatus: document.getElementById('blast-status'),
      invStrip: document.getElementById('inventory-strip'),
      hideHint: document.getElementById('hide-hint'),
      alertBanner: document.getElementById('alert-banner'),
      // 笔记阅读器
      noteModal: document.getElementById('note-modal'),
      noteTitle: document.getElementById('note-title'),
      noteBody: document.getElementById('note-body'),
      noteCloseBtn: document.getElementById('note-close'),
      // 密码终端
      keypadModal: document.getElementById('keypad-modal'),
      keypadDisplay: document.getElementById('keypad-display'),
      keypadStatus: document.getElementById('keypad-status'),
      keypadClueHint: document.getElementById('keypad-clue-hint'),
      keypadCloseBtn: document.getElementById('keypad-close'),
      // 笔记本与平面地图
      journalModal: document.getElementById('journal-modal'),
      journalClues: document.getElementById('journal-clues'),
      journalNotes: document.getElementById('journal-notes'),
      mapCanvas: document.getElementById('map-canvas'),
      journalCloseBtn: document.getElementById('journal-close'),
      // 暂停设置
      pauseModal: document.getElementById('pause-modal'),
      resumeBtn: document.getElementById('btn-resume'),
      restartBtn: document.getElementById('btn-restart'),
      vhsToggle: document.getElementById('opt-vhs'),
      lowFlashToggle: document.getElementById('opt-lowflash'),
      sensRange: document.getElementById('opt-sens'),
      volRange: document.getElementById('opt-vol'),
      // 死亡界面
      deathScreen: document.getElementById('death-screen'),
      checkpointBtn: document.getElementById('btn-checkpoint'),
      deathRestartBtn: document.getElementById('btn-death-restart'),
      // 结局界面
      endingScreen: document.getElementById('ending-screen'),
      endingTag: document.getElementById('ending-tag'),
      endingTitle: document.getElementById('ending-title'),
      endingDesc: document.getElementById('ending-desc'),
      endingStats: document.getElementById('ending-stats'),
      endingRestartBtn: document.getElementById('btn-ending-restart'),
    };

    // 开始游戏
    this.ui.startBtn.addEventListener('click', () => {
      this.audio.init();
      this.audio.setPhoneRinging(true);
      this.mode = 'playing';
      this.ui.titleScreen.classList.add('hidden');
      this.ui.hud.classList.remove('hidden');
      this._requestPointerLock();
      this._showSubtitle('凌晨 00:42 · 地下四层突然跳闸。桌上那部老式红色电话响个不停……', 6.5);
    });

    // 关闭弹窗按钮
    this.ui.noteCloseBtn.addEventListener('click', () => this._closeModal());
    this.ui.keypadCloseBtn.addEventListener('click', () => this._closeModal());
    this.ui.journalCloseBtn.addEventListener('click', () => this._closeModal());

    // 密码按键事件
    document.querySelectorAll('.kp-key').forEach((btn) => {
      btn.addEventListener('click', () => this._onKeypadPress(btn.dataset.key));
    });

    // 暂停菜单
    this.ui.resumeBtn.addEventListener('click', () => this._resumeFromPause());
    this.ui.restartBtn.addEventListener('click', () => window.location.reload());
    this.ui.deathRestartBtn.addEventListener('click', () => window.location.reload());
    this.ui.endingRestartBtn.addEventListener('click', () => window.location.reload());
    this.ui.checkpointBtn.addEventListener('click', () => this._respawnCheckpoint());

    this.ui.vhsToggle.addEventListener('change', (e) => {
      this.fxState.vhsMode = e.target.checked ? 0.55 : 0.08;
    });
    this.ui.lowFlashToggle.addEventListener('change', (e) => {
      this.fxState.lowFlash = e.target.checked;
    });
    this.ui.sensRange.addEventListener('input', (e) => {
      this.fxState.sensitivity = parseFloat(e.target.value);
    });
    this.ui.volRange.addEventListener('input', (e) => {
      this.audio.setVolume(parseFloat(e.target.value));
    });
  }

  _bindEvents() {
    window.addEventListener('resize', () => {
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(window.innerWidth, window.innerHeight);
      this.postFX.resize(window.innerWidth, window.innerHeight);
    });

    document.addEventListener('pointerlockchange', () => {
      this.isPointerLocked = document.pointerLockElement === this.canvas;
    });

    // 点击画布重新锁定鼠标（无弹窗时）
    this.canvas.addEventListener('mousedown', (e) => {
      if (this.mode !== 'playing') return;
      this.audio.init();
      if (e.button === 2) {
        this._triggerFlashBlast();
        return;
      }
      if (!this.isPointerLocked) {
        this._requestPointerLock();
        this.mouseDragging = true;
        this.lastMouseX = e.clientX;
        this.lastMouseY = e.clientY;
      }
    });
    window.addEventListener('mouseup', () => {
      this.mouseDragging = false;
    });
    window.addEventListener('contextmenu', (e) => {
      if (this.mode === 'playing') e.preventDefault();
    });

    // 鼠标视角移动（同时兼容 PointerLock 与左键拖拽回退）
    window.addEventListener('mousemove', (e) => {
      if (this.mode !== 'playing') return;
      let dx = 0;
      let dy = 0;
      if (this.isPointerLocked) {
        dx = e.movementX || 0;
        dy = e.movementY || 0;
      } else if (this.mouseDragging) {
        dx = e.clientX - this.lastMouseX;
        dy = e.clientY - this.lastMouseY;
        this.lastMouseX = e.clientX;
        this.lastMouseY = e.clientY;
      } else {
        return;
      }
      const sens = 0.0021 * this.fxState.sensitivity;
      this._applyLookDelta(-dx * sens, -dy * sens);
    });

    window.addEventListener('keydown', (e) => {
      const code = e.code;
      if (code === 'Tab') {
        e.preventDefault();
        if (this.mode === 'playing') this._openJournal();
        else if (this.mode === 'modal' && this.activeModal === 'journal') this._closeModal();
        return;
      }
      if (code === 'Escape') {
        if (this.mode === 'modal') {
          this._closeModal();
        } else if (this.mode === 'playing') {
          this._openPause();
        } else if (this.mode === 'paused') {
          this._resumeFromPause();
        }
        return;
      }
      // 密码终端界面直接支持键盘数字输入！
      if (this.mode === 'modal' && this.activeModal === 'keypad') {
        if (e.key >= '0' && e.key <= '9') this._onKeypadPress(e.key);
        else if (e.key === 'Backspace') this._onKeypadPress('CLR');
        else if (e.key === 'Enter') this._onKeypadPress('OK');
        return;
      }
      if (this.mode === 'modal' && (code === 'KeyE' || code === 'Space')) {
        this._closeModal();
        return;
      }
      if (this.mode !== 'playing') return;

      this.keys.add(code);

      if (code === 'KeyF') this._toggleFlashlight();
      if (code === 'KeyQ') this._triggerFlashBlast();
      if (code === 'KeyC' || code === 'ControlLeft') {
        if (!this.player.hidingLocker) this.player.isCrouching = !this.player.isCrouching;
      }
      if (code === 'KeyE') this._interact();
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });
  }

  _requestPointerLock() {
    if (this.canvas.requestPointerLock) {
      try {
        const res = this.canvas.requestPointerLock();
        if (res && typeof res.catch === 'function') res.catch(() => {});
      } catch (_) {}
    }
  }

  _exitPointerLock() {
    if (document.pointerLockElement && document.exitPointerLock) {
      try {
        document.exitPointerLock();
      } catch (_) {}
    }
  }

  _applyLookDelta(dyaw, dpitch) {
    this.player.yaw += dyaw;
    this.player.pitch = Math.max(-1.28, Math.min(1.28, this.player.pitch + dpitch));

    // 躲在铁皮柜内时，水平视角限制在柜门正前方 ±58° 范围，模拟真实透过百叶缝窥视！
    if (this.player.hidingLocker) {
      const base = this.player.hidingLocker.lookYaw + Math.PI; // Three.js 相机默认看向 -Z
      let diff = this.player.yaw - base;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      diff = Math.max(-0.98, Math.min(0.98, diff));
      this.player.yaw = base + diff;
    }

    this.swayX = Math.max(-0.045, Math.min(0.045, this.swayX + dyaw * 0.45));
    this.swayY = Math.max(-0.045, Math.min(0.045, this.swayY + dpitch * 0.45));
  }

  // =========================================================================
  // 核心玩家动作：手电、强光爆闪、交互逻辑
  // =========================================================================
  _toggleFlashlight() {
    if (!this.player.hasFlashlight) {
      this._showToast('先在值班室办公桌上拾取老式手电筒');
      return;
    }
    if (!this.player.flashlightOn && this.player.battery <= 1) {
      this._showToast('手电电量耗尽，等待电容缓慢回充……');
      return;
    }
    this.player.flashlightOn = !this.player.flashlightOn;
    this.audio.playClick(this.player.flashlightOn ? 1280 : 920);
  }

  _triggerFlashBlast() {
    if (!this.player.hasFlashlight) return;
    if (this.player.hidingLocker) {
      this._showToast('躲在铁柜内无法使用强光爆闪');
      return;
    }
    if (this.player.flashCooldown > 0) {
      this._showToast(`强光爆闪充能中（还剩 ${Math.ceil(this.player.flashCooldown)} 秒）`);
      return;
    }

    this.player.flashCooldown = 11.0;
    this.player.flashBlastVisual = 1.0;
    this.player.battery = Math.max(8, this.player.battery - 14);
    this.audio.playFlashBang();

    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
    const stunned = this.entity.applyFlashStun(this.player.pos, fwd);
    if (stunned) {
      this.audio.playEntityStun();
      this.fxState.shake = 0.35;
      this._showSubtitle('强光正中面门！「四号旧影」发出刺耳嘶吼并痛苦僵直——快跑！', 4.2);
    } else {
      this._showToast('强光爆闪已释放！');
    }
  }

  // 查找准星对准且在交互距离内的最佳交互对象
  _findFocusedInteractable() {
    if (this.player.hidingLocker) {
      return { type: 'exit_locker', label: '走出铁皮衣柜', data: this.player.hidingLocker };
    }
    const camPos = this.camera.position;
    const camDir = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
    let best = null;
    let bestScore = Infinity;

    for (let i = 0; i < this.level.interactables.length; i++) {
      const it = this.level.interactables[i];
      if (it.type === 'item' && it.data.picked) continue;
      const toItem = new THREE.Vector3().subVectors(it.pos, camPos);
      const dist = toItem.length();
      if (dist > it.radius) continue;
      toItem.normalize();
      const dot = toItem.dot(camDir);
      if (dot < 0.72) continue;

      const score = dist * (1.25 - dot);
      if (score < bestScore) {
        bestScore = score;
        best = it;
      }
    }
    return best;
  }

  _getDynamicLabel(it) {
    if (!it) return '';
    if (it.type === 'exit_locker') return '[E] 推门离开铁皮衣柜';
    if (it.type === 'phone') {
      return it.data.answered ? '[E] 重听红色电话残留杂音' : '[E] 接听响铃的红色电话';
    }
    if (it.type === 'door') {
      const d = it.data;
      if (d.locked) {
        if (d.lockType === 'power') return `[E] ${d.name}（断电锁定 · 需前往 403 合闸）`;
        if (d.lockType === 'key402') {
          return this.story.inventory.has('key402')
            ? `[E] 用 402 铜钥匙解锁 ${d.name}`
            : `[E] ${d.name}（已上锁 · 需 402 铜钥匙）`;
        }
        if (d.lockType === 'key404') {
          return this.story.inventory.has('key404')
            ? `[E] 用染血铁钥匙开启 ${d.name}`
            : `[E] ${d.name}（重锁封存 · 需 404 铁钥匙）`;
        }
        if (d.lockType === 'insideLatch') {
          const fromInside = this.player.pos.z > d.insideSide.val;
          return fromInside ? `[E] 拉开内侧插销开启 ${d.name}` : `[E] ${d.name}（从另一侧插销锁死）`;
        }
      }
      return d.isOpen ? `[E] 关闭 ${d.name}` : `[E] 打开 ${d.name}`;
    }
    if (it.type === 'breaker') {
      const p = it.data;
      if (p.powerOn) return '高压总配电闸（已供电运行）';
      if (!p.fuseInserted) {
        return this.story.inventory.has('fuse')
          ? '[E] 安装高压铜芯保险丝'
          : '[E] 高压配电闸（缺保险丝 · 搜索配电室工作台）';
      }
      return '[E] 合上高压总电闸（恢复全层电力）';
    }
    if (it.type === 'keypad') {
      if (this.level.elevatorState.isOpen) return '电梯门已开启 · 迅速进入轿厢撤离！';
      if (!this.story.powerRestored) return '[E] 电梯终端（未通电 · 先去 403 合闸）';
      return '[E] 操作电梯磁卡与密码终端';
    }
    return `[E] ${it.label}`;
  }

  _interact() {
    const target = this._findFocusedInteractable();
    if (!target) return;

    // 走出躲藏柜
    if (target.type === 'exit_locker') {
      const lk = target.data;
      lk.targetAngle = 0;
      lk.collider.enabled = true;
      this.player.pos.set(lk.exitPos.x, 1.62, lk.exitPos.z);
      this.player.hidingLocker = null;
      this.player.sawHide = false;
      this.ui.hideHint.classList.add('hidden');
      this.audio.playDoor('locker');
      return;
    }

    // 躲入铁皮柜
    if (target.type === 'locker') {
      const lk = target.data;
      const entDist = this.entity.pos.distanceTo(this.player.pos);
      const entSees = this.entity.active && entDist < 12 && this.level.hasLineOfSight(this.entity.pos, this.player.pos);
      this.player.hidingLocker = lk;
      this.player.sawHide = entSees;
      this.player.isCrouching = false;
      this.player.flashlightOn = false; // 自动关手电保命！
      lk.collider.enabled = false;
      lk.targetAngle = 0; // 关上柜门从百叶缝偷看
      this.player.pos.set(lk.insidePos.x, 1.56, lk.insidePos.z);
      this.player.yaw = lk.lookYaw + Math.PI; // 面向柜门外
      this.player.pitch = 0;
      this.ui.hideHint.classList.remove('hidden');
      this.audio.playDoor('locker');
      if (entSees) {
        this._showToast('糟了！它看见你躲进柜子了！快出来！');
      } else {
        this._showToast('已躲入铁皮衣柜，屏息透过百叶缝观察外面……');
      }
      return;
    }

    // 接听红色电话
    if (target.type === 'phone') {
      const ps = target.data;
      ps.ringing = false;
      this.audio.setPhoneRinging(false);
      this.audio.playPhoneStatic();
      if (!ps.answered) {
        ps.answered = true;
        this.story.phoneAnswered = true;
        this._showSubtitle(
          '【沙哑失真电流声】：“……别去盯走廊尽头的红门……先去东侧 403 配电室插上保险丝合闸，再去 401 档案室拿 402 钥匙……拿到密码和磁卡就立刻坐电梯逃出去！”',
          8.5
        );
        this.story.objective = this.player.hasFlashlight
          ? '穿过主大厅向东前往 [403 配电室]，寻找保险丝并合上主电闸'
          : '先拾取桌上的 [老式强光手电筒]，再前往东侧 [403 配电室] 合闸';
        this._updateHUD();
      } else {
        this._showSubtitle('听筒里只剩下刺耳的盲音与微弱的喘息回声……', 3.5);
      }
      return;
    }

    // 拾取道具
    if (target.type === 'item') {
      const item = target.data;
      item.picked = true;
      item.group.visible = false;
      this.audio.playPickup('metal');

      if (item.id === 'item_flashlight') {
        this.player.hasFlashlight = true;
        this.player.flashlightOn = true;
        this.viewmodel.visible = true;
        this._showToast('获得【老式强光手电筒】 · [F] 开关 / [Q 或 右键] 强光爆闪震慑');
        if (this.story.phoneAnswered) {
          this.story.objective = '穿过主大厅向东前往 [403 配电室]，寻找保险丝并合上主电闸';
        }
      } else if (item.id === 'item_fuse') {
        this.story.inventory.add('fuse');
        this._showToast('获得【高压铜芯保险丝】 · 装入配电室东墙总配电闸');
        this.story.objective = '将保险丝装入 403 配电室总配电柜，并合上电闸';
      } else if (item.id === 'item_key402') {
        this.story.inventory.add('key402');
        this._saveCheckpoint(-4.7, 3.0, 0, 0, -6.6);
        this._showToast('获得【402 药房铜钥匙】');
        this.story.objective = '前往中横西廊北侧开启 [402 废弃药房]，查看 X 光灯箱密码并寻找 404 钥匙';
      } else if (item.id === 'item_key404') {
        this.story.inventory.add('key404');
        this._saveCheckpoint(-4.7, -3.4, 0, 8.7, 0);
        this._showToast('获得【404 封存室染血铁钥匙】');
        this.story.objective = '前往主纵廊最北端开启 [404 封存室]，夺取电梯总控磁卡';
      } else if (item.id === 'item_keycard') {
        this.story.inventory.add('keycard');
        this._triggerRedAlertSequence();
      }
      this._updateHUD();
      return;
    }

    // 阅读笔记
    if (target.type === 'note') {
      const note = target.data;
      note.read = true;
      this.story.notes.set(note.id, { title: note.title, body: note.body });
      this.audio.playPickup('paper');
      if (note.id === 'note_3') {
        this.story.clues.firstTwo = this.elevatorCode.slice(0, 2);
      }
      this._openNoteModal(note.title, note.body);
      this._updateHUD();
      return;
    }

    // 查看 X 光灯箱
    if (target.type === 'inspect') {
      const info = target.data;
      if (info.clueKey === 'codeLastTwo') {
        this.story.clues.lastTwo = this.elevatorCode.slice(2, 4);
      }
      this.audio.playClick(760);
      this._openNoteModal(info.title, info.body);
      this._updateHUD();
      return;
    }

    // 配电总闸交互
    if (target.type === 'breaker') {
      const p = target.data;
      if (p.powerOn) return;
      if (!p.fuseInserted) {
        if (!this.story.inventory.has('fuse')) {
          this.audio.playDoor('locked');
          this._showToast('配电箱缺少高压保险丝，请检查配电室角落的工作台');
          return;
        }
        p.fuseInserted = true;
        p.fuseMesh.visible = true;
        p.ledMat.color.setHex(0xffaa22);
        p.ledMat.emissive.setHex(0xff9911);
        p.glow.color.setHex(0xff9911);
        this.audio.playClick(950);
        this._showToast('已安装高压铜芯保险丝！再次按 [E] 合上电闸');
        return;
      }
      // 正式合闸通电！
      p.powerOn = true;
      p.leverPivot.rotation.x = -0.68; // 推至上方合闸位
      p.ledMat.color.setHex(0x28ff78);
      p.ledMat.emissive.setHex(0x18ff68);
      p.glow.color.setHex(0x28ff78);
      this._onPowerRestored();
      return;
    }

    // 开关门逻辑
    if (target.type === 'door') {
      const d = target.data;
      if (d.locked) {
        if (d.lockType === 'power') {
          this.audio.playDoor('locked');
          this._showToast('电子门禁未通电，需先前往东侧 [403 配电室] 合闸供电');
          return;
        }
        if (d.lockType === 'key402') {
          if (this.story.inventory.has('key402')) {
            d.locked = false;
            this._showToast('已用【402 药房铜钥匙】解锁门锁！');
          } else {
            this.audio.playDoor('locked');
            this._showToast('402 药房已上锁，去 [401 档案室] 找铜钥匙');
            return;
          }
        }
        if (d.lockType === 'key404') {
          if (this.story.inventory.has('key404')) {
            d.locked = false;
            this._showToast('锈死锁舌弹开……你推开了 404 封存室的铁门');
          } else {
            this.audio.playDoor('locked');
            this._showToast('404 封存室被重锁封死，先去 [402 药房] 寻找铁钥匙');
            return;
          }
        }
        if (d.lockType === 'insideLatch') {
          if (this.player.pos.z > d.insideSide.val) {
            d.locked = false;
            this._showToast('已拉开内侧插销，打通通往西北走廊的快捷路径！');
          } else {
            this.audio.playDoor('locked');
            this._showToast('此门从药房内部被插销顶死了');
            return;
          }
        }
      }
      d.isOpen = !d.isOpen;
      d.targetAngle = d.isOpen ? d.openAngle : 0;
      d.collider.enabled = !d.isOpen;
      this.audio.playDoor(d.isOpen ? 'open' : 'close');
      this.entity.hearNoise(d.pos, 0.75);
      return;
    }

    // 电梯密码锁终端
    if (target.type === 'keypad') {
      if (this.level.elevatorState.isOpen) return;
      if (!this.story.powerRestored) {
        this.audio.playKeypadTone('err');
        this._showToast('电梯无供电，请先前往 [403 配电室] 恢复主电源');
        return;
      }
      this._openKeypadModal();
    }
  }

  // =========================================================================
  // 重大剧情阶段事件（合闸觉醒、轮椅异动、红警血色追逐）
  // =========================================================================
  _onPowerRestored() {
    this.story.powerRestored = true;
    this.audio.playPowerSwitch();
    this.fxState.shake = 0.25;

    // 解锁 401 档案室电子门并把门禁指示灯变绿
    const door401 = this.level.doors.get('door_401');
    if (door401) {
      door401.locked = false;
      if (door401.ledMat) {
        door401.ledMat.color.setHex(0x22ff77);
        door401.ledMat.emissive.setHex(0x14ee66);
      }
    }
    // 电梯密码灯转为琥珀待机态
    this.level.elevatorState.ledMat.color.setHex(0xffb422);
    this.level.elevatorState.ledMat.emissive.setHex(0xff9911);
    this.level.elevatorState.kpGlow.color.setHex(0xffaa22);

    // 诡异环境微变：原本靠在主纵廊侧边的老轮椅，趁玩家合闸时无声滑到主纵廊中央正面朝向 403！
    if (!this.story.wheelchairMoved) {
      this.story.wheelchairMoved = true;
      this.level.wheelchair.position.set(0.25, 0, 0.35);
      this.level.wheelchair.rotation.y = Math.PI * 0.45;
    }

    // 正式唤醒恐怖实体「四号旧影」在西/北环廊巡逻！
    this.entity.activatePatrol(-8.7, -6.6);
    this._saveCheckpoint(4.7, 3.8, 0, -8.7, -6.6);

    setTimeout(() => {
      if (this.mode === 'playing') {
        this.audio.playScareStinger(0.55);
        this._showSubtitle(
          '轰隆——主电源恢复，401 档案室门禁已绿灯解锁！但走廊深处传来了尖锐的金属拖地声……它醒了！关手电或躲进铁柜能规避它。',
          8.0
        );
      }
    }, 900);

    this.story.objective = '避开走廊巡逻的「四号旧影」，前往西侧 [401 档案室] 查明密码前两位并拿取 402 铜钥匙';
    this._updateHUD();
  }

  _triggerRedAlertSequence() {
    this.story.alertMode = true;
    this.audio.playScareStinger(1.0);
    this.fxState.shake = 0.55;
    this.fxState.glitch = 0.85;
    this.scene.fog.color.setHex(0x160404);
    this.scene.fog.density = 0.095;
    this.ui.alertBanner.classList.remove('hidden');

    // 强行震开 404 铁门防止玩家手忙脚乱被卡住
    const d404 = this.level.doors.get('door_404');
    if (d404) {
      d404.isOpen = true;
      d404.targetAngle = d404.openAngle;
      d404.collider.enabled = false;
    }

    // 实体在安全但充满压迫的距离刷出（中横廊或东南角），立刻进入血色狂暴追踪！
    this.entity.enterFrenzy(8.7, -6.6);
    this._saveCheckpoint(0, -10.5, 0, 8.7, -6.6);

    this._showSubtitle(
      '【全层防灾警报触发】已夺取电梯总控磁卡！「四号旧影」进入狂暴追踪——立刻沿环廊冲回南侧主大厅电梯，刷卡输入 4 位密码逃生！',
      9.0
    );
    this.story.objective = '立刻逃回南侧 [主电梯大厅]，在终端刷卡并输入 4 位密码撤离！';
    this._updateHUD();
  }

  _saveCheckpoint(px, pz, yaw, ex, ez) {
    this.story.checkpoint = {
      pos: new THREE.Vector3(px, 1.62, pz),
      yaw,
      entitySpawn: new THREE.Vector3(ex, 0, ez),
    };
  }

  // =========================================================================
  // 弹窗系统（笔记阅读器 / 电梯电子密码锁 / 档案与平面地图 / 暂停）
  // =========================================================================
  _openNoteModal(title, body) {
    this.mode = 'modal';
    this.activeModal = 'note';
    this.keys.clear();
    this._exitPointerLock();
    this.ui.noteTitle.textContent = title;
    this.ui.noteBody.textContent = body;
    this.ui.noteModal.classList.remove('hidden');
  }

  _openKeypadModal() {
    this.mode = 'modal';
    this.activeModal = 'keypad';
    this.keys.clear();
    this._exitPointerLock();
    this.keypadInput = '';

    const hasCard = this.story.inventory.has('keycard');
    this.ui.keypadDisplay.textContent = '----';
    this.ui.keypadStatus.textContent = hasCard
      ? '✓ 已识别【电梯总控磁卡】 · 请输入 4 位应急撤离密码'
      : '✕ 缺少【电梯总控磁卡】（需前往最北端 404 封存室夺取）';
    this.ui.keypadStatus.style.color = hasCard ? '#5effa8' : '#ff6666';

    const c1 = this.story.clues.firstTwo || '??';
    const c2 = this.story.clues.lastTwo || '??';
    this.ui.keypadClueHint.textContent = `已掌握密码线索：[ ${c1}${c2} ]  (401档案室: ${c1} / 402 X光灯箱: ${c2})`;
    this.ui.keypadModal.classList.remove('hidden');
  }

  _onKeypadPress(key) {
    if (key === 'CLR') {
      this.keypadInput = '';
      this.audio.playKeypadTone('key');
      this.ui.keypadDisplay.textContent = '----';
      return;
    }
    if (key === 'OK') {
      if (!this.story.inventory.has('keycard')) {
        this.audio.playKeypadTone('err');
        this.ui.keypadStatus.textContent = '✕ 拒绝访问：尚未插入 404 封存室的【电梯总控磁卡】！';
        return;
      }
      if (this.keypadInput === this.elevatorCode) {
        this.audio.playKeypadTone('ok');
        this.audio.playElevatorRumble();
        this.level.elevatorState.isOpen = true;
        this.level.elevatorState.collider.enabled = false;
        this.level.elevatorState.ledMat.color.setHex(0x28ff88);
        this.level.elevatorState.ledMat.emissive.setHex(0x20ff78);
        this.level.elevatorState.kpGlow.color.setHex(0x28ff88);
        this._closeModal();
        this._showSubtitle('密码验证通过！电梯双门正在拉开——快冲进电梯轿厢！', 6.0);
        this.story.objective = '立刻冲进南侧敞开的电梯轿厢撤离！';
        this._updateHUD();
      } else {
        this.audio.playKeypadTone('err');
        this.keypadInput = '';
        this.ui.keypadDisplay.textContent = 'ERR!';
        this.ui.keypadStatus.textContent = '✕ 密码错误！请核对 401 档案与 402 X光灯箱线索';
      }
      return;
    }
    if (this.keypadInput.length < 4) {
      this.keypadInput += key;
      this.audio.playKeypadTone('key');
      this.ui.keypadDisplay.textContent = this.keypadInput.padEnd(4, '-');
    }
  }

  _openJournal() {
    this.mode = 'modal';
    this.activeModal = 'journal';
    this.keys.clear();
    this._exitPointerLock();

    const c1 = this.story.clues.firstTwo || '??';
    const c2 = this.story.clues.lastTwo || '??';
    this.ui.journalClues.innerHTML = `
      <div>当前目标：<strong>${this.story.objective}</strong></div>
      <div style="margin-top:6px;">电梯应急密码线索：<span style="color:#6effb0;font-family:monospace;font-size:15px;letter-spacing:2px;">${c1}${c2}</span>
        <span style="opacity:.7;font-size:12px;">（401档案：${c1} · 402 X光灯箱：${c2}）</span>
      </div>
    `;

    if (this.story.notes.size === 0) {
      this.ui.journalNotes.innerHTML = '<div style="opacity:.6;">尚未收集任何纸质卷宗。留意各房间桌面与病床旁的文件。</div>';
    } else {
      let html = '';
      this.story.notes.forEach((n) => {
        html += `<div class="j-note-card"><div class="j-note-title">${n.title}</div><div class="j-note-body">${n.body.replace(/\n/g, '<br>')}</div></div>`;
      });
      this.ui.journalNotes.innerHTML = html;
    }

    this._drawMiniMap();
    this.ui.journalModal.classList.remove('hidden');
  }

  // 在随身笔记本中绘制清晰的 1998 地下四层手绘蓝图与玩家实时定位箭头
  _drawMiniMap() {
    const c = this.ui.mapCanvas;
    const ctx = c.getContext('2d');
    const w = c.width;
    const h = c.height;
    ctx.fillStyle = '#0c1513';
    ctx.fillRect(0, 0, w, h);

    // 坐标映射：X[-11..11] -> [12..w-12], Z[-15..15.5] -> [12..h-12]
    const mx = (x) => ((x + 11) / 22) * (w - 24) + 12;
    const mz = (z) => ((z + 15) / 30.5) * (h - 24) + 12;

    const drawRoom = (x1, z1, x2, z2, fill, label, textCol = '#a8cfc2') => {
      const rx = mx(x1);
      const rz = mz(z1);
      const rw = mx(x2) - rx;
      const rh = mz(z2) - rz;
      ctx.fillStyle = fill;
      ctx.fillRect(rx, rz, rw, rh);
      ctx.strokeStyle = '#3a6156';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(rx, rz, rw, rh);
      if (label) {
        ctx.fillStyle = textCol;
        ctx.font = 'bold 11px "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, rx + rw / 2, rz + rh / 2);
      }
    };

    // 走廊底图
    drawRoom(-10, -8, 10, 12, '#13211e', '');
    // 各独立房间
    drawRoom(-10, 6, -4, 12, '#1c302b', '值班室');
    drawRoom(-4, 6, 4, 12, '#182b26', '电梯大厅');
    drawRoom(-1.5, 12, 1.5, 14.7, '#224538', '电梯', '#6effb2');
    drawRoom(-7.4, 1.6, -2.0, 6.0, '#1e332e', '401 档案');
    drawRoom(-7.4, -5.2, -2.0, -1.6, '#1c3837', '402 药房');
    drawRoom(2.0, 1.6, 7.4, 7.2, '#302b1b', '403 配电', '#f2da83');
    drawRoom(2.0, -5.2, 7.4, -1.6, '#212b29', '405 病房');
    drawRoom(-3.6, -14.2, 3.6, -8.0, '#3a1414', '404 封存室', '#ff9999');

    // 标出铁皮躲藏柜（小方块）
    ctx.fillStyle = '#62a88c';
    this.level.lockers.forEach((lk) => {
      ctx.fillRect(mx(lk.insidePos.x) - 3, mz(lk.insidePos.z) - 3, 6, 6);
    });

    // 标出玩家实时位置与朝向三角
    const px = mx(this.player.pos.x);
    const pz = mz(this.player.pos.z);
    ctx.save();
    ctx.translate(px, pz);
    ctx.rotate(-this.player.yaw);
    ctx.fillStyle = '#ffec85';
    ctx.beginPath();
    ctx.moveTo(0, -8);
    ctx.lineTo(-5, 6);
    ctx.lineTo(5, 6);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  _closeModal() {
    this.ui.noteModal.classList.add('hidden');
    this.ui.keypadModal.classList.add('hidden');
    this.ui.journalModal.classList.add('hidden');
    this.activeModal = null;
    this.mode = 'playing';
    this._requestPointerLock();
  }

  _openPause() {
    this.mode = 'paused';
    this.keys.clear();
    this._exitPointerLock();
    this.ui.pauseModal.classList.remove('hidden');
  }

  _resumeFromPause() {
    this.ui.pauseModal.classList.add('hidden');
    this.mode = 'playing';
    this._requestPointerLock();
  }

  // =========================================================================
  // 死亡高能演出、检查点复活与双结局通关
  // =========================================================================
  _triggerCaughtDeath() {
    if (this.mode === 'dying' || this.mode === 'dead') return;
    this.mode = 'dying';
    this.deathTimer = 0;
    this.keys.clear();
    this._exitPointerLock();
    // 若在柜子里被揪出来，强行重置躲藏状态
    if (this.player.hidingLocker) {
      this.player.hidingLocker.collider.enabled = true;
      this.player.hidingLocker = null;
      this.ui.hideHint.classList.add('hidden');
    }
    this.audio.playScareStinger(1.0);
    this.fxState.glitch = 1.0;
    this.fxState.shake = 0.85;
  }

  _respawnCheckpoint() {
    const cp = this.story.checkpoint;
    this.player.pos.copy(cp.pos);
    this.player.yaw = cp.yaw;
    this.player.pitch = 0;
    this.player.stamina = 100;
    this.player.battery = Math.max(60, this.player.battery);
    this.player.flashCooldown = 0;
    this.player.hidingLocker = null;
    this.player.sawHide = false;

    if (this.entity.active) {
      this.entity.pos.copy(cp.entitySpawn);
      this.entity.group.position.copy(cp.entitySpawn);
      this.entity.state = this.story.alertMode ? 'frenzy' : 'patrol';
      this.entity.path = [];
      this.entity.stunTimer = 0;
    }

    this.fxState.fade = 0;
    this.fxState.glitch = 0;
    this.fxState.fear = 0;
    this.ui.deathScreen.classList.add('hidden');
    this.mode = 'playing';
    this._requestPointerLock();
    this._showToast('已从最近安全检查点恢复进度');
  }

  _triggerEscapeEnding() {
    if (this.mode === 'escaping' || this.mode === 'ending') return;
    this.mode = 'escaping';
    this.escapeTimer = 0;
    this.player.inSafeElevator = true;
    this.keys.clear();
    this._exitPointerLock();

    // 电梯门在身后轰隆急合！
    this.level.elevatorState.isOpen = false;
    this.level.elevatorState.collider.enabled = true;
    this.audio.playElevatorRumble();
    this.fxState.shake = 0.32;
    this._showSubtitle('电梯双门在它扑来的前一秒轰然合拢——钢缆启动，你正离开地下四层……', 4.0);
  }

  _showFinalEndingScreen() {
    this.mode = 'ending';
    this.audio.setPhoneRinging(false);
    this.ui.hud.classList.add('hidden');
    this.ui.alertBanner.classList.add('hidden');

    const totalNotes = 5;
    const collected = this.story.notes.size;
    const isTrueEnding = collected >= 4;
    const mins = Math.floor(this.playTime / 60);
    const secs = Math.floor(this.playTime % 60);
    const grade = isTrueEnding && this.entity.spottedCount <= 2 ? 'S' : (collected >= 3 ? 'A' : 'B');

    this.ui.endingTag.textContent = isTrueEnding ? 'TRUE ENDING · 真结局解锁' : 'ENDING A · 幸存撤离';
    this.ui.endingTitle.textContent = isTrueEnding ? '《第七号值班员的轮回》' : '《逃离回廊 · 1998》';
    this.ui.endingDesc.textContent = isTrueEnding
      ? '电梯门在一楼大厅缓缓打开，清晨的冷空气涌入肺腑。你低头看向紧攥在手心的那份泛黄卷宗，才惊觉封存日期一栏的笔迹与自己如出一辙——那扇 404 红门背后困住的执念，终于被你亲手带出了无尽的 1998 年深夜。'
      : '随着钢缆剧烈一震，电梯冲出漆黑压抑的地下四层。身后铁门上残留的沉重撞击声渐渐远去。你活了下来，但关于四号封存室与那位失踪值班员的全部真相，仍沉睡在未读完的泛黄档案里……';

    this.ui.endingStats.innerHTML = `
      <div class="stat-item"><span>通关用时</span><strong>${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}</strong></div>
      <div class="stat-item"><span>收集卷宗</span><strong>${collected} / ${totalNotes}</strong></div>
      <div class="stat-item"><span>被实体发觉</span><strong>${this.entity.spottedCount} 次</strong></div>
      <div class="stat-item"><span>夜巡评级</span><strong class="grade">${grade}</strong></div>
    `;
    this.ui.endingScreen.classList.remove('hidden');
  }

  // =========================================================================
  // HUD 与提示辅助
  // =========================================================================
  _showSubtitle(text, sec = 5.0) {
    this.ui.subtitleBox.textContent = text;
    this.ui.subtitleBox.classList.remove('hidden');
    this.subtitleTimer = sec;
  }

  _showToast(text, sec = 3.2) {
    this.ui.toastBox.textContent = text;
    this.ui.toastBox.classList.remove('hidden');
    this.toastTimer = sec;
  }

  _getCurrentZoneName() {
    const x = this.player.pos.x;
    const z = this.player.pos.z;
    if (z > 12.1) return '主撤离电梯';
    if (z < -8.0) return '404 封存室';
    if (x < -4.0 && z > 6.0) return '夜班值班室';
    if (x >= -4.0 && x <= 4.0 && z > 6.0) return '电梯主大厅';
    if (x >= -7.4 && x <= -2.0 && z >= 1.6 && z <= 6.0) return '401 档案室';
    if (x >= -7.4 && x <= -2.0 && z >= -5.2 && z <= -1.6) return '402 废弃药房';
    if (x >= 2.0 && x <= 7.4 && z >= 1.6 && z <= 7.2) return '403 配电室';
    if (x >= 2.0 && x <= 7.4 && z >= -5.2 && z <= -1.6) return '405 隔离病房';
    return 'B4 地下回廊';
  }

  _updateHUD() {
    this.ui.objectiveText.textContent = this.story.objective;
    const labels = [];
    if (this.player.hasFlashlight) labels.push('🔦 手电');
    if (this.story.inventory.has('fuse') && !this.level.powerPanelState.fuseInserted) labels.push('⚡ 高压保险丝');
    if (this.story.inventory.has('key402')) labels.push('🔑 402铜钥匙');
    if (this.story.inventory.has('key404')) labels.push('🗝 404染血钥匙');
    if (this.story.inventory.has('keycard')) labels.push('💳 电梯总控磁卡');
    if (this.story.clues.firstTwo || this.story.clues.lastTwo) {
      labels.push(`🔢 密码:${this.story.clues.firstTwo || '??'}${this.story.clues.lastTwo || '??'}`);
    }
    this.ui.invStrip.innerHTML = labels.map(t => `<span class="inv-pill">${t}</span>`).join('');
  }

  // =========================================================================
  // 每帧更新与主渲染循环
  // =========================================================================
  _updatePlayer(dt, time) {
    // 键盘方向键支持视角旋转（兼容无鼠标或触控板）
    const turnSpeed = 1.9 * dt;
    if (this.keys.has('ArrowLeft')) this._applyLookDelta(turnSpeed, 0);
    if (this.keys.has('ArrowRight')) this._applyLookDelta(-turnSpeed, 0);
    if (this.keys.has('ArrowUp')) this._applyLookDelta(0, turnSpeed * 0.65);
    if (this.keys.has('ArrowDown')) this._applyLookDelta(0, -turnSpeed * 0.65);

    const p = this.player;
    let moved = false;

    if (!p.hidingLocker) {
      let fwd = 0;
      let right = 0;
      if (this.keys.has('KeyW')) fwd += 1;
      if (this.keys.has('KeyS')) fwd -= 1;
      if (this.keys.has('KeyD')) right += 1;
      if (this.keys.has('KeyA')) right -= 1;

      const wantRun = (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight')) && fwd > 0 && !p.isCrouching && p.stamina > 6;
      p.isRunning = wantRun && (fwd !== 0 || right !== 0);

      if (p.isRunning) {
        p.stamina = Math.max(0, p.stamina - 24 * dt);
      } else {
        p.stamina = Math.min(100, p.stamina + 16 * dt);
      }

      const speed = p.isCrouching ? 1.65 : p.isRunning ? 4.85 : 2.95;

      if (fwd !== 0 || right !== 0) {
        const len = Math.hypot(fwd, right);
        fwd /= len;
        right /= len;
        const sinY = Math.sin(p.yaw);
        const cosY = Math.cos(p.yaw);
        // Three.js 前方是 (-sinY, -cosY)，右方是 (cosY, -sinY)
        const vx = (-sinY * fwd + cosY * right) * speed;
        const vz = (-cosY * fwd - sinY * right) * speed;

        p.pos.x += vx * dt;
        p.pos.z += vz * dt;
        this.level.resolveCollision(p.pos, 0.34);
        moved = true;

        // 写实步态头摆 + 水磨石脚步声节奏
        const bobFreq = p.isRunning ? 12.5 : p.isCrouching ? 6.0 : 8.5;
        p.bobPhase += dt * bobFreq;
        p.stepAccum += dt * (p.isRunning ? 2.8 : p.isCrouching ? 1.25 : 1.95);
        if (p.stepAccum >= 1.0) {
          p.stepAccum = 0;
          this.audio.playFootstep(p.isRunning ? 'run' : p.isCrouching ? 'crouch' : 'walk');
        }
      }
    } else {
      p.isRunning = false;
      p.stamina = Math.min(100, p.stamina + 18 * dt);
    }

    // 眼高平滑过渡（蹲伏 / 站立 / 柜中）
    const targetEye = p.hidingLocker ? 1.56 : p.isCrouching ? 1.0 : 1.62;
    p.eyeHeight += (targetEye - p.eyeHeight) * Math.min(1, dt * 10);

    // 相机位置、步态起伏与震动叠加
    const bobAmp = moved ? (p.isRunning ? 0.052 : p.isCrouching ? 0.018 : 0.032) : 0.005;
    const bobY = moved ? Math.sin(p.bobPhase) * bobAmp : Math.sin(time * 1.6) * 0.006;
    const bobX = moved ? Math.cos(p.bobPhase * 0.5) * bobAmp * 0.65 : 0;

    const shakeAmt = this.fxState.shake * 0.055;
    this.fxState.shake = Math.max(0, this.fxState.shake - dt * 1.4);

    this.camera.position.set(
      p.pos.x + bobX + (Math.random() - 0.5) * shakeAmt,
      p.eyeHeight + bobY + (Math.random() - 0.5) * shakeAmt,
      p.pos.z + (Math.random() - 0.5) * shakeAmt
    );
    this.camera.rotation.order = 'YXZ';
    this.camera.rotation.y = p.yaw;
    this.camera.rotation.x = p.pitch;
    this.camera.rotation.z = moved ? -Math.cos(p.bobPhase * 0.5) * (p.isRunning ? 0.016 : 0.007) : 0;

    // 手电电量、爆闪充能与视口模型惯性动画
    if (p.flashCooldown > 0) p.flashCooldown = Math.max(0, p.flashCooldown - dt);
    if (p.flashBlastVisual > 0) p.flashBlastVisual = Math.max(0, p.flashBlastVisual - dt * 2.8);

    if (p.hasFlashlight && p.flashlightOn) {
      p.battery = Math.max(0, p.battery - dt * 0.42); // 缓慢掉电保持紧迫感但不刁难
      if (p.battery <= 0.5) p.flashlightOn = false;
    } else if (p.hasFlashlight) {
      p.battery = Math.min(100, p.battery + dt * 2.8); // 关手电自动回充！鼓励潜行战术
    }

    // 实体靠近时手电产生恐怖不稳定微闪！
    let flashFlicker = 1.0;
    if (this.fxState.fear > 0.42 && !this.fxState.lowFlash) {
      if (Math.sin(time * 38) * Math.cos(time * 19) > 0.65) flashFlicker = 0.25;
    }
    const onAmt = p.hasFlashlight && p.flashlightOn ? flashFlicker : 0;
    this.spotMain.intensity = 34.0 * onAmt + p.flashBlastVisual * 85.0;
    this.spotFill.intensity = 9.0 * onAmt + p.flashBlastVisual * 65.0;
    this.lensMat.color.setHex(onAmt > 0.1 ? 0xfff5dc : 0x1e2020);
    this.volConeMat.uniforms.uOpacity.value = onAmt > 0.1 ? 0.14 * onAmt : 0;

    // 视口手电筒惯性摆动
    this.swayX *= Math.max(0, 1 - dt * 9);
    this.swayY *= Math.max(0, 1 - dt * 9);
    this.viewmodel.visible = p.hasFlashlight && !p.hidingLocker;
    this.viewmodel.position.set(
      0.24 - this.swayX * 0.7 + (moved ? Math.cos(p.bobPhase * 0.5) * 0.012 : 0),
      -0.23 + this.swayY * 0.6 + (moved ? Math.abs(Math.sin(p.bobPhase * 0.5)) * 0.014 : Math.sin(time * 1.8) * 0.004),
      -0.38
    );
    this.viewmodel.rotation.set(p.isRunning ? -0.22 : 0.02, this.swayX * 1.4, -this.swayX * 1.8);

    // 剧情触发器 A：玩家首次踏入主纵廊中段 (Z < 2.2) 时触发爆灯 + 404 门口鬼影闪现！
    if (!this.story.corridorScareDone && !this.story.powerRestored && Math.abs(p.pos.x) < 2.2 && p.pos.z < 2.2) {
      this.story.corridorScareDone = true;
      const midLamp = this.level.flickers.find(l => l.id === 'lamp_corridor_mid');
      if (midLamp) midLamp.broken = true;
      this.audio.playBulbPop();
      this.audio.playScareStinger(0.75);
      this.fxState.glitch = 0.72;
      this.fxState.shake = 0.35;
      this.entity.triggerApparition(0, -6.5, p.pos, 1.45);
      this._showSubtitle('啪！头顶荧光灯管突然炸灭……走廊尽头的红光里，似乎站着一个高得不正常的人影！', 5.5);
    }

    // 剧情触发器 B：电梯门已打开，玩家冲入电梯轿厢深处 (Z > 12.85) -> 完美通关逃脱！
    if (this.level.elevatorState.isOpen && Math.abs(p.pos.x) < 1.5 && p.pos.z > 12.85) {
      this._triggerEscapeEnding();
    }
  }

  _animate() {
    requestAnimationFrame(() => this._animate());

    const dt = Math.min(0.05, this.clock.getDelta());
    this.elapsed += dt;
    const t = this.elapsed;

    // 空气浮尘缓缓漂浮
    const dPos = this.dustPoints.geometry.attributes.position;
    for (let i = 0; i < dPos.count; i++) {
      let y = dPos.getY(i) - dt * 0.045;
      if (y < 0.2) y = 3.2;
      dPos.setY(i, y);
    }
    dPos.needsUpdate = true;

    // 1. 标题界面：实时 3D 电影级长廊缓推运镜！
    if (this.mode === 'title') {
      this.camera.position.set(Math.sin(t * 0.22) * 0.42, 1.45 + Math.sin(t * 0.45) * 0.06, 5.2 - Math.sin(t * 0.16) * 1.4);
      this.camera.lookAt(0, 1.38, -8.0);
      this.level.update(dt, t, {
        powerRestored: false,
        alertMode: false,
        lowFlash: false,
        entityDist: 99,
        camPos: this.camera.position,
      });
      this.postFX.render(this.scene, this.camera, {
        time: t,
        fear: 0.14,
        glitch: 0.06,
        flash: 0,
        vhsMode: 0.55,
        alert: 0,
        fade: 0,
      });
      return;
    }

    // 2. 正常游玩态
    if (this.mode === 'playing') {
      this.playTime += dt;
      this._updatePlayer(dt, t);

      // 计算相机右向量用于 3D 声音声像
      const camRight = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion);
      const entRes = this.entity.update(dt, t, {
        pos: this.player.pos,
        right: camRight,
        isHiding: !!this.player.hidingLocker,
        sawHide: this.player.sawHide,
        isCrouching: this.player.isCrouching,
        isRunning: this.player.isRunning,
        flashlightOn: this.player.flashlightOn,
        alertMode: this.story.alertMode,
        inSafeElevator: this.player.inSafeElevator,
      });

      if (entRes.spottedNow) {
        this.audio.playScareStinger(0.82);
        this.fxState.glitch = Math.max(this.fxState.glitch, 0.78);
        this.fxState.shake = Math.max(this.fxState.shake, 0.4);
        this._showToast('它发现你了！快关灯躲入铁柜或按 [Q/右键] 强光爆闪！', 3.6);
      }

      if (entRes.caught) {
        this._triggerCaughtDeath();
      }

      this.fxState.fear += (entRes.fear - this.fxState.fear) * Math.min(1, dt * 4.2);
      const targetGlitch = entRes.dist < 6.5 && this.entity.visible ? (1 - entRes.dist / 6.5) * 0.55 : 0;
      this.fxState.glitch = Math.max(targetGlitch, this.fxState.glitch - dt * 1.15);

      const lvlRes = this.level.update(dt, t, {
        powerRestored: this.story.powerRestored,
        alertMode: this.story.alertMode,
        lowFlash: this.fxState.lowFlash,
        entityDist: entRes.dist,
        camPos: this.camera.position,
      });

      const phoneDist = this.player.pos.distanceTo(this.level.phoneState.group.position);
      this.audio.update(dt, t, {
        entityActive: this.entity.active,
        entityMoving: entRes.moving,
        entityDist: entRes.dist,
        entityPan: entRes.pan,
        fear: this.fxState.fear,
        alertMode: this.story.alertMode,
        phoneDist,
        powerRestored: this.story.powerRestored,
        flickerBoost: lvlRes.flickerBoost,
      });

      // 准星与交互提示更新
      this.focusedTarget = this._findFocusedInteractable();
      if (this.focusedTarget) {
        this.ui.crosshair.classList.add('active');
        this.ui.promptBox.textContent = this._getDynamicLabel(this.focusedTarget);
        this.ui.promptBox.classList.remove('hidden');
      } else {
        this.ui.crosshair.classList.remove('active');
        this.ui.promptBox.classList.add('hidden');
      }

      // 实时刷新 HUD 数值、时间戳与所在房间
      const sec = Math.floor(this.playTime) % 60;
      const min = (42 + Math.floor(this.playTime / 60)) % 60;
      this.ui.recTime.textContent = `1998-11-04 00:${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
      this.ui.roomBadge.textContent = this._getCurrentZoneName();
      this.ui.batteryBar.style.width = `${Math.round(this.player.battery)}%`;
      this.ui.staminaBar.style.width = `${Math.round(this.player.stamina)}%`;
      this.ui.blastStatus.textContent = !this.player.hasFlashlight
        ? '未持手电'
        : this.player.flashCooldown > 0
          ? `爆闪冷却 ${Math.ceil(this.player.flashCooldown)}s`
          : '爆闪就绪 [Q/右键]';
      this.ui.blastStatus.classList.toggle('ready', this.player.hasFlashlight && this.player.flashCooldown <= 0);
    }

    // 3. 死亡高能演出态（镜头强拉向实体惨白面孔 + 画面剧烈撕裂）
    if (this.mode === 'dying') {
      this.deathTimer += dt;
      const facePos = new THREE.Vector3(this.entity.pos.x, 2.02, this.entity.pos.z);
      const fwd = new THREE.Vector3(Math.sin(this.entity.yaw), 0, Math.cos(this.entity.yaw));
      const camTarget = facePos.clone().addScaledVector(fwd, 0.72);
      this.camera.position.lerp(camTarget, Math.min(1, dt * 11));
      this.camera.lookAt(facePos.x + (Math.random() - 0.5) * 0.08, facePos.y + (Math.random() - 0.5) * 0.08, facePos.z);
      this.spotMain.intensity = 60.0;
      this.fxState.glitch = 1.0;
      this.fxState.fear = 1.0;
      this.fxState.fade = Math.min(1, Math.max(0, (this.deathTimer - 1.15) * 1.4));
      this.fxState.fadeColor = 0x050000;

      if (this.deathTimer >= 1.95) {
        this.mode = 'dead';
        this.ui.deathScreen.classList.remove('hidden');
      }
    }

    // 4. 电梯逃生过场（门轰隆关合，画面由暗转白进入结局报告！）
    if (this.mode === 'escaping') {
      this.escapeTimer += dt;
      this.level.update(dt, t, {
        powerRestored: true,
        alertMode: this.story.alertMode,
        lowFlash: true,
        entityDist: 5,
        camPos: this.camera.position,
      });
      this.camera.position.x = this.player.pos.x + (Math.random() - 0.5) * 0.025;
      this.camera.position.y = 1.62 + (Math.random() - 0.5) * 0.02;
      this.camera.lookAt(0, 1.5, 11.5); // 回望正在合拢的电梯铁门！
      this.fxState.fade = Math.min(1, Math.max(0, (this.escapeTimer - 1.4) / 1.8));
      this.fxState.fadeColor = 0xe8efe9;

      if (this.escapeTimer >= 3.4) {
        this._showFinalEndingScreen();
      }
    }

    // 字幕与提示定时隐退
    if (this.subtitleTimer > 0) {
      this.subtitleTimer -= dt;
      if (this.subtitleTimer <= 0) this.ui.subtitleBox.classList.add('hidden');
    }
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) this.ui.toastBox.classList.add('hidden');
    }

    // 最终经过自研电影级后处理着色器输出到屏幕
    this.postFX.render(this.scene, this.camera, {
      time: t,
      fear: this.fxState.fear,
      glitch: this.fxState.glitch,
      flash: this.player.flashBlastVisual * (this.fxState.lowFlash ? 0.35 : 0.85),
      vhsMode: this.fxState.vhsMode,
      alert: this.story.alertMode ? 0.9 : 0,
      fade: this.fxState.fade,
      fadeColor: this.fxState.fadeColor,
    });
  }
}

function bootGame() {
  if (!window.__CORRIDOR_GAME__) {
    window.__CORRIDOR_GAME__ = new CorridorHorrorGame();
  }
}

if (document.readyState === 'loading') {
  window.addEventListener('DOMContentLoaded', bootGame);
} else {
  bootGame();
}
