// 全程序化 Web Audio 3D 恐怖声场引擎（零外部音频资源依赖，实时合成）
export class HorrorAudioEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.noiseBuffer = null;
    this.enabled = false;
    this.volume = 0.8;

    // 持续动态音源节点
    this.droneGain = null;
    this.buzzGain = null;
    this.scrapeGain = null;
    this.scrapePanner = null;
    this.scrapeFilter = null;
    this.alarmGain = null;
    this.alarmOsc = null;
    this.ringTimer = 0;
    this.ringActive = false;
    this.heartbeatAccum = 0;
  }

  init() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      this.enabled = true;
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();

    // 主压缩器，防止高能尖啸或叠加音效爆音破音
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.knee.value = 18;
    comp.ratio.value = 8;
    comp.attack.value = 0.005;
    comp.release.value = 0.2;

    this.master = this.ctx.createGain();
    this.master.gain.value = this.volume;
    this.master.connect(comp);
    comp.connect(this.ctx.destination);

    // 生成 2 秒白噪声缓存（供脚步、拖地金属声、电流声、门声复用）
    const sr = this.ctx.sampleRate;
    this.noiseBuffer = this.ctx.createBuffer(1, sr * 2, sr);
    const data = this.noiseBuffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    this._setupAmbientDrone();
    this._setupFluorescentBuzz();
    this._setupEntityScrape();
    this._setupAlarmLoop();
    this.enabled = true;
  }

  setVolume(v) {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.05);
    }
  }

  // 1. 地下空间次声波压迫底噪（双失谐低频 + 低通噪声）
  _setupAmbientDrone() {
    const ctx = this.ctx;
    this.droneGain = ctx.createGain();
    this.droneGain.gain.value = 0.16;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 135;

    const osc1 = ctx.createOscillator();
    osc1.type = 'sawtooth';
    osc1.frequency.value = 44;

    const osc2 = ctx.createOscillator();
    osc2.type = 'triangle';
    osc2.frequency.value = 46.8; // 制造 2.8Hz 诡异低频拍频压迫感

    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.11;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 32;
    lfo.connect(lfoGain);
    lfoGain.connect(filter.frequency);

    osc1.connect(filter);
    osc2.connect(filter);
    filter.connect(this.droneGain);
    this.droneGain.connect(this.master);

    osc1.start();
    osc2.start();
    lfo.start();
  }

  // 2. 老式荧光灯管 100Hz 镇流器电流嗡鸣
  _setupFluorescentBuzz() {
    const ctx = this.ctx;
    this.buzzGain = ctx.createGain();
    this.buzzGain.gain.value = 0.014;

    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.value = 100;

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 420;
    bp.Q.value = 3.5;

    osc.connect(bp);
    bp.connect(this.buzzGain);
    this.buzzGain.connect(this.master);
    osc.start();
  }

  // 3. 恐怖实体拖行金属输液杆的尖锐刮擦水磨石声（带左右立体声声像）
  _setupEntityScrape() {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;

    this.scrapeFilter = ctx.createBiquadFilter();
    this.scrapeFilter.type = 'bandpass';
    this.scrapeFilter.frequency.value = 1480;
    this.scrapeFilter.Q.value = 9.0;

    this.scrapeGain = ctx.createGain();
    this.scrapeGain.gain.value = 0.0;

    if (ctx.createStereoPanner) {
      this.scrapePanner = ctx.createStereoPanner();
      src.connect(this.scrapeFilter);
      this.scrapeFilter.connect(this.scrapeGain);
      this.scrapeGain.connect(this.scrapePanner);
      this.scrapePanner.connect(this.master);
    } else {
      src.connect(this.scrapeFilter);
      this.scrapeFilter.connect(this.scrapeGain);
      this.scrapeGain.connect(this.master);
    }
    src.start();
  }

  // 4. 第四幕血色防灾低沉警报
  _setupAlarmLoop() {
    const ctx = this.ctx;
    this.alarmOsc = ctx.createOscillator();
    this.alarmOsc.type = 'sawtooth';
    this.alarmOsc.frequency.value = 260;

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 620;

    this.alarmGain = ctx.createGain();
    this.alarmGain.gain.value = 0;

    this.alarmOsc.connect(lp);
    lp.connect(this.alarmGain);
    this.alarmGain.connect(this.master);
    this.alarmOsc.start();
  }

  // 每帧更新动态声场（心跳频率、实体拖地声像、老电话铃、红警、荧光灯嗡鸣）
  update(dt, time, state) {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;

    // 实体拖行金属杆声场（根据距离、移动速度与左右方位）
    const scrapeAmt = state.entityActive && state.entityMoving
      ? Math.max(0, 1 - state.entityDist / 16) ** 1.7 * 0.24
      : 0;
    this.scrapeGain.gain.setTargetAtTime(scrapeAmt, now, 0.08);
    if (this.scrapeFilter) {
      this.scrapeFilter.frequency.setTargetAtTime(1150 + Math.sin(time * 5.2) * 340, now, 0.06);
    }
    if (this.scrapePanner && typeof state.entityPan === 'number') {
      this.scrapePanner.pan.setTargetAtTime(Math.max(-0.95, Math.min(0.95, state.entityPan)), now, 0.08);
    }

    // 恐惧值驱动真实双拍心跳声 (Lub-Dub)
    const fear = Math.max(0, Math.min(1, state.fear || 0));
    if (fear > 0.14) {
      const bpm = 68 + fear * 102;
      const interval = 60 / bpm;
      this.heartbeatAccum += dt;
      if (this.heartbeatAccum >= interval) {
        this.heartbeatAccum = 0;
        this.playHeartbeat(0.16 + fear * 0.48);
      }
    } else {
      this.heartbeatAccum = 0;
    }

    // 警报鸣响（升降调工业警报）
    if (state.alertMode) {
      const cycle = (time * 0.55) % 1;
      const freq = cycle < 0.55 ? 210 + (cycle / 0.55) * 190 : 400 - ((cycle - 0.55) / 0.45) * 190;
      this.alarmOsc.frequency.setTargetAtTime(freq, now, 0.05);
      const pulse = cycle < 0.78 ? 0.085 : 0.015;
      this.alarmGain.gain.setTargetAtTime(pulse, now, 0.08);
    } else {
      this.alarmGain.gain.setTargetAtTime(0, now, 0.12);
    }

    // 值班室老式机械拨盘电话振铃（响 1.4 秒停 2.1 秒）
    if (this.ringActive) {
      this.ringTimer += dt;
      const mod = this.ringTimer % 3.5;
      if (mod < 1.35 && Math.floor(mod * 22) !== Math.floor((mod - dt) * 22)) {
        this._playPhoneBellStrike(state.phoneDist || 2);
      }
    }

    // 荧光灯电流嗡鸣随故障闪烁强度起伏
    const buzzTarget = state.powerRestored ? 0.022 : 0.011;
    this.buzzGain.gain.setTargetAtTime(buzzTarget * (state.flickerBoost ? 2.4 : 1.0), now, 0.04);
  }

  setPhoneRinging(active) {
    this.ringActive = active;
    if (active) this.ringTimer = 0;
  }

  _playPhoneBellStrike(dist) {
    if (!this.ctx) return;
    const atten = Math.max(0.05, Math.min(1, 1 - dist / 18));
    const now = this.ctx.currentTime;
    [1380, 1890].forEach((freq, i) => {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now);
      g.gain.setValueAtTime(0.09 * atten * (i === 0 ? 1 : 0.7), now);
      g.gain.exponentialRampToValueAtTime(0.0008, now + 0.06);
      osc.connect(g);
      g.connect(this.master);
      osc.start(now);
      osc.stop(now + 0.065);
    });
  }

  // 双拍心跳
  playHeartbeat(gainVal = 0.35) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const beat = (offset, pitch, vol) => {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(pitch, now + offset);
      osc.frequency.exponentialRampToValueAtTime(28, now + offset + 0.14);
      g.gain.setValueAtTime(0.001, now + offset);
      g.gain.linearRampToValueAtTime(vol, now + offset + 0.025);
      g.gain.exponentialRampToValueAtTime(0.0008, now + offset + 0.18);
      osc.connect(g);
      g.connect(this.master);
      osc.start(now + offset);
      osc.stop(now + offset + 0.2);
    };
    beat(0, 68, gainVal);
    beat(0.19, 54, gainVal * 0.7);
  }

  // 水磨石地面脚步声（走 / 跑 / 潜行）
  playFootstep(mode = 'walk') {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;
    const vol = mode === 'run' ? 0.24 : mode === 'crouch' ? 0.06 : 0.14;

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(mode === 'run' ? 680 + Math.random() * 240 : 480 + Math.random() * 180, now);
    bp.Q.value = 1.9;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.095);

    src.connect(bp);
    bp.connect(g);
    g.connect(this.master);
    src.start(now, Math.random() * 1.2, 0.11);

    // 鞋底低频敲击
    const thud = this.ctx.createOscillator();
    const tg = this.ctx.createGain();
    thud.type = 'sine';
    thud.frequency.setValueAtTime(mode === 'run' ? 115 : 88, now);
    thud.frequency.exponentialRampToValueAtTime(34, now + 0.065);
    tg.gain.setValueAtTime(vol * 0.85, now);
    tg.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
    thud.connect(tg);
    tg.connect(this.master);
    thud.start(now);
    thud.stop(now + 0.08);
  }

  // 手电筒开关咔哒声
  playClick(pitch = 1200) {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(pitch, now);
    osc.frequency.exponentialRampToValueAtTime(220, now + 0.025);
    g.gain.setValueAtTime(0.11, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.03);
    osc.connect(g);
    g.connect(this.master);
    osc.start(now);
    osc.stop(now + 0.035);
  }

  // 强光爆闪电容放电尖鸣
  playFlashBang() {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(2600, now);
    osc.frequency.exponentialRampToValueAtTime(520, now + 0.35);
    g.gain.setValueAtTime(0.28, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
    osc.connect(g);
    g.connect(this.master);
    osc.start(now);
    osc.stop(now + 0.45);

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.32, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    src.connect(ng);
    ng.connect(this.master);
    src.start(now, 0, 0.18);
  }

  // 老门吱呀声 / 铁柜金属哐当声 / 上锁晃动声
  playDoor(type = 'open') {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;
    if (type === 'locked') {
      [0, 0.09].forEach(dt => {
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(160, now + dt);
        osc.frequency.exponentialRampToValueAtTime(65, now + dt + 0.06);
        g.gain.setValueAtTime(0.2, now + dt);
        g.gain.exponentialRampToValueAtTime(0.001, now + dt + 0.07);
        osc.connect(g);
        g.connect(this.master);
        osc.start(now + dt);
        osc.stop(now + dt + 0.08);
      });
      return;
    }

    if (type === 'locker') {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(840, now);
      bp.Q.value = 4.2;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.28, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
      src.connect(bp);
      bp.connect(g);
      g.connect(this.master);
      src.start(now, 0, 0.25);
      return;
    }

    // 生锈门轴吱呀声
    const osc = this.ctx.createOscillator();
    const bp = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(type === 'open' ? 235 : 310, now);
    osc.frequency.linearRampToValueAtTime(type === 'open' ? 390 : 190, now + 0.34);
    osc.frequency.linearRampToValueAtTime(type === 'open' ? 280 : 150, now + 0.56);
    bp.type = 'bandpass';
    bp.frequency.value = 620;
    bp.Q.value = 5.5;
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.11, now + 0.08);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.58);
    osc.connect(bp);
    bp.connect(g);
    g.connect(this.master);
    osc.start(now);
    osc.stop(now + 0.6);
  }

  // 高压电闸合闸重击 + 变压器嗡鸣启动
  playPowerSwitch() {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(52, now);
    osc.frequency.linearRampToValueAtTime(108, now + 1.1);
    g.gain.setValueAtTime(0.32, now);
    g.gain.exponentialRampToValueAtTime(0.002, now + 1.4);
    osc.connect(g);
    g.connect(this.master);
    osc.start(now);
    osc.stop(now + 1.45);
    this.playDoor('locker');
  }

  // 拾取关键物品（清脆金属/纸张）
  playPickup(kind = 'metal') {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;
    if (kind === 'paper') {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const hp = this.ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 1800;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.14, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      src.connect(hp);
      hp.connect(g);
      g.connect(this.master);
      src.start(now, 0.2, 0.18);
      return;
    }
    [880, 1320].forEach((f, idx) => {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, now + idx * 0.05);
      g.gain.setValueAtTime(0.11, now + idx * 0.05);
      g.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.05 + 0.18);
      osc.connect(g);
      g.connect(this.master);
      osc.start(now + idx * 0.05);
      osc.stop(now + idx * 0.05 + 0.2);
    });
  }

  // 电子密码键音（正确/错误/普通按键）
  playKeypadTone(kind = 'key') {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;
    if (kind === 'ok') {
      [660, 880, 1180].forEach((f, i) => {
        const o = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        o.type = 'sine';
        o.frequency.value = f;
        g.gain.setValueAtTime(0.13, now + i * 0.09);
        g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.09 + 0.15);
        o.connect(g); g.connect(this.master);
        o.start(now + i * 0.09); o.stop(now + i * 0.09 + 0.16);
      });
      return;
    }
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = kind === 'err' ? 'sawtooth' : 'square';
    o.frequency.value = kind === 'err' ? 175 : 940 + Math.random() * 60;
    g.gain.setValueAtTime(kind === 'err' ? 0.16 : 0.08, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + (kind === 'err' ? 0.3 : 0.07));
    o.connect(g); g.connect(this.master);
    o.start(now); o.stop(now + (kind === 'err' ? 0.32 : 0.08));
  }

  // 老电话失真电流杂音（模拟诡异留言接听）
  playPhoneStatic() {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1100, now);
    bp.Q.value = 3.2;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.12, now);
    g.gain.linearRampToValueAtTime(0.05, now + 1.4);
    g.gain.exponentialRampToValueAtTime(0.001, now + 2.4);
    src.connect(bp); bp.connect(g); g.connect(this.master);
    src.start(now); src.stop(now + 2.5);
  }

  // 高能惊吓 / 恐怖片刺耳弦乐滑音 + 次声重击（Stinger）
  playScareStinger(intensity = 0.85) {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;

    // 次声波重击
    const sub = this.ctx.createOscillator();
    const sg = this.ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(98, now);
    sub.frequency.exponentialRampToValueAtTime(24, now + 0.75);
    sg.gain.setValueAtTime(0.55 * intensity, now);
    sg.gain.exponentialRampToValueAtTime(0.001, now + 0.85);
    sub.connect(sg); sg.connect(this.master);
    sub.start(now); sub.stop(now + 0.9);

    // 不和谐小提琴/金属尖啸滑音（小二度冲突频率）
    [510, 542, 1085, 1148].forEach((baseFreq, i) => {
      const o = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      o.type = i % 2 === 0 ? 'sawtooth' : 'triangle';
      o.frequency.setValueAtTime(baseFreq, now);
      o.frequency.exponentialRampToValueAtTime(baseFreq * 1.42, now + 0.55);
      g.gain.setValueAtTime(0.14 * intensity, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.72);
      o.connect(g); g.connect(this.master);
      o.start(now); o.stop(now + 0.75);
    });

    // 金属爆裂噪点
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.28 * intensity, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
    src.connect(ng); ng.connect(this.master);
    src.start(now, 0, 0.5);
  }

  // 远方重物撞击 / 荧光灯管爆灭声
  playBulbPop() {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 1200;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.32, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    src.connect(hp); hp.connect(g); g.connect(this.master);
    src.start(now, 0, 0.16);
  }

  // 实体受强光爆闪时的痛苦低吼
  playEntityStun() {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;
    [320, 341, 670].forEach(f => {
      const o = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(f * 1.3, now);
      o.frequency.exponentialRampToValueAtTime(f * 0.42, now + 0.9);
      g.gain.setValueAtTime(0.13, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.95);
      o.connect(g); g.connect(this.master);
      o.start(now); o.stop(now + 1.0);
    });
  }

  // 电梯重型铁门合拢与运行
  playElevatorRumble() {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    const lp = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(58, now);
    o.frequency.linearRampToValueAtTime(74, now + 2.2);
    lp.type = 'lowpass';
    lp.frequency.value = 180;
    g.gain.setValueAtTime(0.24, now);
    g.gain.linearRampToValueAtTime(0.18, now + 2.0);
    g.gain.exponentialRampToValueAtTime(0.001, now + 3.2);
    o.connect(lp); lp.connect(g); g.connect(this.master);
    o.start(now); o.stop(now + 3.3);
  }
}
